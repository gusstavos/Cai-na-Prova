import { Feather } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { collection, getDocs, query, where } from "firebase/firestore";
import { router } from "expo-router";
import * as Linking from "expo-linking";
import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Platform,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import Animated, { FadeInDown } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  useAcceptBooking,
  useCancelBooking,
  useCompleteBooking,
  useDeclineBooking,
  useSubmitReview,
  useSubmitStudentReview,
} from "@workspace/api-client-react";

import { StarRating, StarsDisplay } from "@/components/StarRating";
import { useAuth } from "@/context/AuthContext";
import { useColors } from "@/hooks/useColors";
import { db } from "@/lib/firebase";
import { Booking, BookingStatus } from "@/types";

function getStatusConfig(status: BookingStatus, isTeacher: boolean) {
  switch (status) {
    case "awaiting_payment":
      return { label: "Aguardando pagamento", color: "#F59E0B", bg: "#FEF3C7" };
    case "awaiting_teacher_confirmation":
      return {
        label: isTeacher ? "Aguardando confirmação" : "Aguardando professor",
        color: "#F59E0B",
        bg: "#FEF3C7",
      };
    case "confirmed":
      return { label: "Aula confirmada", color: "#10B981", bg: "#D1FAE5" };
    case "completed":
      return { label: "Concluída", color: "#6366F1", bg: "#E0E7FF" };
    case "refunded":
      return { label: "Reembolsada", color: "#0EA5E9", bg: "#E0F2FE" };
    case "cancelled":
      return { label: "Cancelada", color: "#EF4444", bg: "#FEE2E2" };
    default:
      return { label: status, color: "#64748B", bg: "#E2E8F0" };
  }
}

const LESSON_DURATION_MS = 60 * 60 * 1000;

/**
 * Whether the lesson's scheduled hour has passed. Booking date/time are Brazil
 * local wall-clock values; Brazil has no DST, so a fixed -03:00 offset matches
 * the server's completion gate regardless of the device timezone.
 */
function lessonHasEnded(b: Booking): boolean {
  if (!b.date || !b.time) return false;
  const start = new Date(`${b.date}T${b.time}:00-03:00`).getTime();
  if (Number.isNaN(start)) return false;
  return Date.now() >= start + LESSON_DURATION_MS;
}

export default function BookingsScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();

  const [bookings, setBookings] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const fetchBookings = useCallback(async () => {
    if (!user) return;
    try {
      const field = user.role === "parent" ? "parentId" : "teacherId";
      const q = query(collection(db, "bookings"), where(field, "==", user.uid));
      const snap = await getDocs(q);
      const data = snap.docs.map((d) => ({ id: d.id, ...d.data() } as Booking));
      data.sort((a, b) => b.createdAt - a.createdAt);
      setBookings(data);
    } catch {
      setBookings([]);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [user]);

  useEffect(() => {
    fetchBookings();
  }, [fetchBookings]);

  const acceptBooking = useAcceptBooking();
  const declineBooking = useDeclineBooking();
  const cancelBookingMut = useCancelBooking();
  const completeBookingMut = useCompleteBooking();
  const submitReviewMut = useSubmitReview();
  const submitStudentReviewMut = useSubmitStudentReview();

  const patchBooking = useCallback(
    (id: string, patch: Partial<Booking>) => {
      setBookings((prev) =>
        prev.map((b) => (b.id === id ? { ...b, ...patch } : b)),
      );
    },
    [],
  );

  const handleAccept = async (booking: Booking) => {
    try {
      const res = await acceptBooking.mutateAsync({ id: booking.id });
      patchBooking(booking.id, {
        status: res.status as BookingStatus,
        meetLink: res.meetLink ?? undefined,
      });
    } catch {
      Alert.alert("Erro", "Não foi possível confirmar a aula. Tente novamente.");
    }
  };

  const handleDecline = (booking: Booking) => {
    Alert.alert(
      "Recusar aula",
      "Ao recusar, o pagamento será devolvido integralmente ao responsável. Deseja continuar?",
      [
        { text: "Voltar", style: "cancel" },
        {
          text: "Recusar",
          style: "destructive",
          onPress: async () => {
            try {
              const res = await declineBooking.mutateAsync({ id: booking.id });
              patchBooking(booking.id, { status: res.status as BookingStatus });
            } catch {
              Alert.alert(
                "Erro",
                "Não foi possível recusar a aula. Tente novamente.",
              );
            }
          },
        },
      ],
    );
  };

  const handleCancel = (booking: Booking) => {
    const isTeacher = user?.role === "teacher";
    Alert.alert(
      "Cancelar aula",
      isTeacher
        ? "Ao cancelar, o pagamento será devolvido integralmente ao responsável. Deseja continuar?"
        : "Ao cancelar, o valor pago será devolvido integralmente para você. Deseja continuar?",
      [
        { text: "Voltar", style: "cancel" },
        {
          text: "Cancelar aula",
          style: "destructive",
          onPress: async () => {
            try {
              const res = await cancelBookingMut.mutateAsync({ id: booking.id });
              patchBooking(booking.id, { status: res.status as BookingStatus });
            } catch {
              Alert.alert(
                "Erro",
                "Não foi possível cancelar a aula. Tente novamente.",
              );
            }
          },
        },
      ],
    );
  };

  const handleComplete = (booking: Booking) => {
    Alert.alert(
      "Concluir aula",
      "Confirme que a aula foi realizada.",
      [
        { text: "Voltar", style: "cancel" },
        {
          text: "Concluir",
          onPress: async () => {
            try {
              const res = await completeBookingMut.mutateAsync({
                id: booking.id,
              });
              patchBooking(booking.id, { status: res.status as BookingStatus });
            } catch {
              Alert.alert(
                "Erro",
                "Não foi possível concluir a aula. Tente novamente.",
              );
            }
          },
        },
      ],
    );
  };

  const handleSubmitReview = async (
    booking: Booking,
    rating: number,
    comment: string,
  ) => {
    try {
      await submitReviewMut.mutateAsync({
        id: booking.id,
        data: { rating, comment: comment.trim() || undefined },
      });
      patchBooking(booking.id, { reviewed: true, rating });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch {
      Alert.alert(
        "Erro",
        "Não foi possível enviar a avaliação. Tente novamente.",
      );
      throw new Error("review_failed");
    }
  };

  const handleSubmitStudentReview = async (booking: Booking, rating: number) => {
    try {
      await submitStudentReviewMut.mutateAsync({
        id: booking.id,
        data: { rating },
      });
      patchBooking(booking.id, { studentReviewed: true, studentRating: rating });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch {
      Alert.alert(
        "Erro",
        "Não foi possível enviar a avaliação. Tente novamente.",
      );
      throw new Error("student_review_failed");
    }
  };

  const isTeacher = user?.role === "teacher";

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View
        style={[
          styles.header,
          {
            paddingTop: insets.top + (Platform.OS === "web" ? 67 : 0) + 16,
            backgroundColor: colors.card,
            borderBottomColor: colors.border,
          },
        ]}
      >
        <Text style={[styles.title, { color: colors.foreground }]}>
          {isTeacher ? "Solicitações" : "Meus agendamentos"}
        </Text>
        <View style={[styles.badge, { backgroundColor: colors.secondary }]}>
          <Text style={[styles.badgeText, { color: colors.primary }]}>
            {
              bookings.filter(
                (b) => b.status === "awaiting_teacher_confirmation",
              ).length
            }{" "}
            pendentes
          </Text>
        </View>
      </View>

      {loading ? (
        <View style={styles.centered}>
          <ActivityIndicator color={colors.primary} size="large" />
        </View>
      ) : bookings.length === 0 ? (
        <View style={styles.centered}>
          <Feather name="calendar" size={48} color={colors.mutedForeground} />
          <Text style={[styles.emptyTitle, { color: colors.foreground }]}>Nenhum agendamento</Text>
          <Text style={[styles.emptyText, { color: colors.mutedForeground }]}>
            {isTeacher
              ? "Quando alguém solicitar uma aula, aparecerá aqui"
              : "Encontre um professor e agende uma aula"}
          </Text>
        </View>
      ) : (
        <FlatList
          data={bookings}
          keyExtractor={(b) => b.id}
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 100 }]}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => { setRefreshing(true); fetchBookings(); }}
              tintColor={colors.primary}
            />
          }
          renderItem={({ item, index }) => (
            <Animated.View entering={FadeInDown.delay(index * 60).springify()}>
              <BookingCard
                booking={item}
                colors={colors}
                isTeacher={isTeacher}
                onConfirm={() => handleAccept(item)}
                onDecline={() => handleDecline(item)}
                onCancel={() => handleCancel(item)}
                onComplete={() => handleComplete(item)}
                onReview={(rating, comment) =>
                  handleSubmitReview(item, rating, comment)
                }
                onRateStudent={(rating) =>
                  handleSubmitStudentReview(item, rating)
                }
              />
            </Animated.View>
          )}
        />
      )}
    </View>
  );
}

function BookingCard({
  booking,
  colors,
  isTeacher,
  onConfirm,
  onDecline,
  onCancel,
  onComplete,
  onReview,
  onRateStudent,
}: {
  booking: Booking;
  colors: any;
  isTeacher: boolean;
  onConfirm: () => void;
  onDecline: () => void;
  onCancel: () => void;
  onComplete: () => void;
  onReview: (rating: number, comment: string) => Promise<void>;
  onRateStudent: (rating: number) => Promise<void>;
}) {
  const [reviewRating, setReviewRating] = useState(0);
  const [reviewComment, setReviewComment] = useState("");
  const [submittingReview, setSubmittingReview] = useState(false);
  const [studentRating, setStudentRating] = useState(0);
  const [submittingStudentReview, setSubmittingStudentReview] = useState(false);
  const canComplete =
    booking.status === "confirmed" && lessonHasEnded(booking);
  // Either party can cancel a paid lesson before it is completed. The teacher's
  // pre-acceptance action is "Recusar" (decline); cancelling applies once the
  // booking is confirmed, and to the parent while awaiting confirmation.
  const canCancel =
    booking.status === "confirmed" ||
    (!isTeacher && booking.status === "awaiting_teacher_confirmation");
  const handleChat = () => router.push(`/chat/${booking.id}`);
  const status = getStatusConfig(booking.status, isTeacher);
  const showChat =
    booking.status !== "cancelled" && booking.status !== "refunded";
  const showReviewPrompt =
    !isTeacher && booking.status === "completed" && !booking.reviewed;
  const showReviewed =
    !isTeacher && booking.status === "completed" && !!booking.reviewed;
  const showStudentReviewPrompt =
    isTeacher && booking.status === "completed" && !booking.studentReviewed;
  const showStudentReviewed =
    isTeacher && booking.status === "completed" && !!booking.studentReviewed;
  const showRefundNote =
    booking.status === "cancelled" || booking.status === "refunded";

  const dateLabel = booking.date
    ? new Date(booking.date + "T00:00").toLocaleDateString("pt-BR", { weekday: "short", day: "numeric", month: "short" })
    : null;

  return (
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <View style={styles.cardTop}>
        <View style={styles.cardLeft}>
          <Text style={[styles.personName, { color: colors.foreground }]}>
            {isTeacher ? booking.parentName : booking.teacherName}
          </Text>
          <View style={styles.metaRow}>
            <View style={[styles.subjectTag, { backgroundColor: colors.secondary }]}>
              <Text style={[styles.subjectTagText, { color: colors.primary }]}>{booking.subject}</Text>
            </View>
            {dateLabel && (
              <View style={styles.dateBadge}>
                <Feather name="calendar" size={11} color={colors.mutedForeground} />
                <Text style={[styles.dateBadgeText, { color: colors.mutedForeground }]}>
                  {dateLabel}{booking.time ? ` • ${booking.time}` : ""}
                </Text>
              </View>
            )}
          </View>
        </View>
        <View style={[styles.statusBadge, { backgroundColor: status.bg }]}>
          <Text style={[styles.statusText, { color: status.color }]}>{status.label}</Text>
        </View>
      </View>

      {showRefundNote && (
        <View style={[styles.refundNote, { backgroundColor: colors.muted }]}>
          <Feather name="rotate-ccw" size={13} color={colors.mutedForeground} />
          <Text style={[styles.refundNoteText, { color: colors.mutedForeground }]}>
            {booking.status === "refunded"
              ? "Pagamento reembolsado ao responsável."
              : "Aula cancelada — pagamento devolvido ao responsável."}
          </Text>
        </View>
      )}

      {booking.content ? (
        <View style={[styles.contentBox, { backgroundColor: colors.muted }]}>
          <Feather name="file-text" size={13} color={colors.primary} />
          <Text style={[styles.contentText, { color: colors.foreground }]}>{booking.content}</Text>
        </View>
      ) : null}

      {booking.notes ? (
        <Text style={[styles.notes, { color: colors.mutedForeground }]}>{booking.notes}</Text>
      ) : null}

      {booking.status === "confirmed" && booking.meetLink && (
        <TouchableOpacity
          style={[styles.joinBtn, { backgroundColor: "#10B981" }]}
          onPress={() => Linking.openURL(booking.meetLink!)}
          activeOpacity={0.85}
        >
          <Feather name="video" size={16} color="#fff" />
          <Text style={styles.joinBtnText}>Entrar na aula</Text>
        </TouchableOpacity>
      )}

      {canComplete && (
        <TouchableOpacity
          style={[styles.completeBtn, { backgroundColor: colors.primary }]}
          onPress={onComplete}
          activeOpacity={0.85}
        >
          <Feather name="check-circle" size={16} color="#fff" />
          <Text style={styles.completeBtnText}>
            {isTeacher ? "Concluir aula" : "Confirmar conclusão da aula"}
          </Text>
        </TouchableOpacity>
      )}

      <View style={styles.actions}>
        {isTeacher && booking.status === "awaiting_teacher_confirmation" && (
          <>
            <TouchableOpacity style={[styles.actionBtn, { backgroundColor: "#D1FAE5" }]} onPress={onConfirm} activeOpacity={0.8}>
              <Feather name="check" size={16} color="#10B981" />
              <Text style={[styles.actionText, { color: "#10B981" }]}>Confirmar</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.actionBtn, { backgroundColor: "#FEE2E2" }]} onPress={onDecline} activeOpacity={0.8}>
              <Feather name="x" size={16} color="#EF4444" />
              <Text style={[styles.actionText, { color: "#EF4444" }]}>Recusar</Text>
            </TouchableOpacity>
          </>
        )}
        {canCancel && (
          <TouchableOpacity
            style={[styles.actionBtn, { backgroundColor: "#FEE2E2" }]}
            onPress={onCancel}
            activeOpacity={0.8}
          >
            <Feather name="x-circle" size={16} color="#EF4444" />
            <Text style={[styles.actionText, { color: "#EF4444" }]}>
              Cancelar aula
            </Text>
          </TouchableOpacity>
        )}
        {showChat && (
          <TouchableOpacity
            style={[styles.chatBtn, { backgroundColor: colors.secondary, borderColor: colors.border }]}
            onPress={handleChat}
            activeOpacity={0.8}
          >
            <Feather name="message-circle" size={15} color={colors.primary} />
            <Text style={[styles.chatBtnText, { color: colors.primary }]}>Chat</Text>
          </TouchableOpacity>
        )}
      </View>

      {showReviewPrompt && (
        <View style={[styles.reviewPrompt, { borderTopColor: colors.border }]}>
          <Text style={[styles.reviewTitle, { color: colors.foreground }]}>
            Avalie o professor
          </Text>
          <StarRating
            value={reviewRating}
            onChange={(v) => {
              setReviewRating(v);
              Haptics.selectionAsync();
            }}
            disabled={submittingReview}
            size={32}
          />
          <TextInput
            style={[styles.reviewInput, { borderColor: colors.border, backgroundColor: colors.muted, color: colors.foreground }]}
            placeholder="Conte como foi a aula (opcional)"
            placeholderTextColor={colors.mutedForeground}
            value={reviewComment}
            onChangeText={setReviewComment}
            multiline
          />
          <TouchableOpacity
            style={[styles.reviewSubmitBtn, { backgroundColor: reviewRating > 0 ? colors.primary : colors.muted }]}
            disabled={reviewRating === 0 || submittingReview}
            onPress={async () => {
              setSubmittingReview(true);
              try {
                await onReview(reviewRating, reviewComment);
              } catch {
                // Error is surfaced by the parent; keep the form for a retry.
              } finally {
                setSubmittingReview(false);
              }
            }}
            activeOpacity={0.85}
          >
            {submittingReview ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.reviewSubmitText}>Enviar avaliação</Text>
            )}
          </TouchableOpacity>
        </View>
      )}

      {showReviewed && (
        <View style={[styles.reviewedBox, { backgroundColor: colors.muted }]}>
          <Text style={[styles.reviewedLabel, { color: colors.mutedForeground }]}>
            Sua avaliação
          </Text>
          <StarsDisplay rating={booking.rating ?? 0} size={16} />
        </View>
      )}

      {showStudentReviewPrompt && (
        <View style={[styles.reviewPrompt, { borderTopColor: colors.border }]}>
          <Text style={[styles.reviewTitle, { color: colors.foreground }]}>
            Avalie o aluno
          </Text>
          <StarRating
            value={studentRating}
            onChange={(v) => {
              setStudentRating(v);
              Haptics.selectionAsync();
            }}
            disabled={submittingStudentReview}
            size={32}
          />
          <TouchableOpacity
            style={[styles.reviewSubmitBtn, { backgroundColor: studentRating > 0 ? colors.primary : colors.muted }]}
            disabled={studentRating === 0 || submittingStudentReview}
            onPress={async () => {
              setSubmittingStudentReview(true);
              try {
                await onRateStudent(studentRating);
              } catch {
                // Error is surfaced by the parent; keep the form for a retry.
              } finally {
                setSubmittingStudentReview(false);
              }
            }}
            activeOpacity={0.85}
          >
            {submittingStudentReview ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.reviewSubmitText}>Enviar avaliação</Text>
            )}
          </TouchableOpacity>
        </View>
      )}

      {showStudentReviewed && (
        <View style={[styles.reviewedBox, { backgroundColor: colors.muted }]}>
          <Text style={[styles.reviewedLabel, { color: colors.mutedForeground }]}>
            Sua avaliação do aluno
          </Text>
          <StarsDisplay rating={booking.studentRating ?? 0} size={16} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { paddingHorizontal: 20, paddingBottom: 16, borderBottomWidth: 1, flexDirection: "row", alignItems: "center", gap: 12 },
  title: { fontSize: 24, fontWeight: "700", fontFamily: "Inter_700Bold", letterSpacing: -0.5, flex: 1 },
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 100 },
  badgeText: { fontSize: 12, fontWeight: "600", fontFamily: "Inter_600SemiBold" },
  centered: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12, paddingHorizontal: 40 },
  emptyTitle: { fontSize: 18, fontWeight: "600", fontFamily: "Inter_600SemiBold", textAlign: "center" },
  emptyText: { fontSize: 14, fontFamily: "Inter_400Regular", textAlign: "center" },
  list: { paddingHorizontal: 20, paddingTop: 16, gap: 12 },
  card: { borderRadius: 16, padding: 16, gap: 10, borderWidth: 1, shadowColor: "#000", shadowOpacity: 0.04, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2 },
  cardTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 8 },
  cardLeft: { flex: 1, gap: 6 },
  personName: { fontSize: 16, fontWeight: "600", fontFamily: "Inter_600SemiBold" },
  metaRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 },
  subjectTag: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  subjectTagText: { fontSize: 11, fontWeight: "600", fontFamily: "Inter_600SemiBold" },
  dateBadge: { flexDirection: "row", alignItems: "center", gap: 4 },
  dateBadgeText: { fontSize: 11, fontFamily: "Inter_400Regular" },
  statusBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 100 },
  statusText: { fontSize: 12, fontWeight: "600", fontFamily: "Inter_600SemiBold" },
  contentBox: { flexDirection: "row", alignItems: "flex-start", gap: 8, padding: 10, borderRadius: 8 },
  contentText: { fontSize: 13, fontFamily: "Inter_400Regular", flex: 1 },
  notes: { fontSize: 13, fontFamily: "Inter_400Regular", fontStyle: "italic" },
  actions: { flexDirection: "row", gap: 10, marginTop: 4 },
  actionBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 10, borderRadius: 10 },
  actionText: { fontSize: 14, fontWeight: "600", fontFamily: "Inter_600SemiBold" },
  chatBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 9, paddingHorizontal: 16, borderRadius: 10, borderWidth: 1 },
  chatBtnText: { fontSize: 13, fontWeight: "600", fontFamily: "Inter_600SemiBold" },
  joinBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingVertical: 13, borderRadius: 12 },
  joinBtnText: { fontSize: 15, fontWeight: "700", fontFamily: "Inter_700Bold", color: "#fff" },
  completeBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingVertical: 13, borderRadius: 12 },
  completeBtnText: { fontSize: 15, fontWeight: "700", fontFamily: "Inter_700Bold", color: "#fff" },
  refundNote: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 8, paddingHorizontal: 10, borderRadius: 8 },
  refundNoteText: { fontSize: 12, fontFamily: "Inter_500Medium", flex: 1 },
  reviewPrompt: { gap: 12, paddingTop: 14, borderTopWidth: 1 },
  reviewTitle: { fontSize: 15, fontWeight: "700", fontFamily: "Inter_700Bold" },
  reviewInput: { borderWidth: 1, borderRadius: 12, padding: 12, fontSize: 14, fontFamily: "Inter_400Regular", textAlignVertical: "top", minHeight: 64 },
  reviewSubmitBtn: { alignItems: "center", justifyContent: "center", paddingVertical: 13, borderRadius: 12 },
  reviewSubmitText: { fontSize: 15, fontWeight: "700", fontFamily: "Inter_700Bold", color: "#fff" },
  reviewedBox: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, paddingVertical: 10, paddingHorizontal: 12, borderRadius: 10 },
  reviewedLabel: { fontSize: 13, fontWeight: "500", fontFamily: "Inter_500Medium" },
});

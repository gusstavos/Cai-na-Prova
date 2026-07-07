import { Feather } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { Image as ExpoImage } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { router, useLocalSearchParams } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { doc, getDoc } from "firebase/firestore";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  useCreateBookingPayment,
  useGetTeacherReviews,
} from "@workspace/api-client-react";
import { calculatePriceReais } from "@workspace/pricing";

import { RatingPill, StarsDisplay } from "@/components/StarRating";
import { useAuth } from "@/context/AuthContext";
import { useColors } from "@/hooks/useColors";
import { db } from "@/lib/firebase";
import {
  DayAvailability,
  EDUCATION_LEVELS,
  EducationLevel,
  Teacher,
  generateTimeSlots,
} from "@/types";

const WEEKDAY_SHORT: Record<string, number> = {
  Domingo: 0, Segunda: 1, Terça: 2, Quarta: 3,
  Quinta: 4, Sexta: 5, Sábado: 6,
};

function getNext30Days(): Date[] {
  const days: Date[] = [];
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  for (let i = 0; i < 30; i++) {
    const d = new Date(today);
    d.setDate(today.getDate() + i);
    days.push(d);
  }
  return days;
}

function formatDate(d: Date): string {
  return d.toISOString().split("T")[0];
}

function getDayName(d: Date): string {
  const names = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
  return names[d.getDay()];
}

export default function TeacherDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const createPaymentSession = useCreateBookingPayment();
  const reviewsQuery = useGetTeacherReviews(id);
  const reviews = reviewsQuery.data?.reviews ?? [];

  const [teacher, setTeacher] = useState<Teacher | null>(null);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);

  const [selectedSubject, setSelectedSubject] = useState("");
  const [content, setContent] = useState("");
  const [notes, setNotes] = useState("");
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const [selectedTime, setSelectedTime] = useState("");
  const [booking, setBooking] = useState(false);

  useEffect(() => {
    const fetch = async () => {
      try {
        const snap = await getDoc(doc(db, "teachers", id!));
        if (snap.exists()) setTeacher({ uid: snap.id, ...snap.data() } as Teacher);
      } catch {
        //
      } finally {
        setLoading(false);
      }
    };
    fetch();
  }, [id]);

  const availableDays = (teacher?.availability ?? [])
    .filter((d) => d.active)
    .map((d) => WEEKDAY_SHORT[d.day]);

  const calendarDays = getNext30Days().filter((d) =>
    availableDays.length > 0 ? availableDays.includes(d.getDay()) : true
  );

  const availableSlots: string[] = selectedDate
    ? (() => {
        const dayName = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"][selectedDate.getDay()];
        const dayData = teacher?.availability?.find((d) => d.day === dayName && d.active);
        return dayData ? generateTimeSlots(dayData.slots) : [];
      })()
    : [];

  const openModal = () => {
    setSelectedSubject(teacher?.subjects[0] ?? "");
    setContent("");
    setNotes("");
    setSelectedDate(calendarDays[0] ?? null);
    setSelectedTime("");
    setShowModal(true);
  };

  const handleBook = async () => {
    if (!selectedSubject) { Alert.alert("Atenção", "Selecione uma matéria."); return; }
    if (!content.trim()) { Alert.alert("Atenção", "Descreva o conteúdo/assunto específico."); return; }
    if (!selectedDate) { Alert.alert("Atenção", "Selecione uma data."); return; }
    if (!selectedTime) { Alert.alert("Atenção", "Selecione um horário."); return; }
    if (!user || !teacher) return;

    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setBooking(true);
    try {
      const { initPoint } = await createPaymentSession.mutateAsync({
        data: {
          teacherId: teacher.uid,
          subject: selectedSubject,
          content: content.trim(),
          notes: notes.trim() || undefined,
          date: formatDate(selectedDate),
          time: selectedTime,
        },
      });

      setShowModal(false);

      // Mercado Pago Checkout Pro is a hosted page; open it in a browser (web +
      // native). The booking only becomes real after the payment is approved
      // (handled by the server webhook).
      if (Platform.OS === "web") {
        await WebBrowser.openBrowserAsync(initPoint);
      } else {
        await WebBrowser.openAuthSessionAsync(
          initPoint,
          "cai-na-prova://payment-return",
        );
      }

      router.push("/(main)/bookings");
    } catch (err) {
      const status =
        (err as { status?: number })?.status ??
        (err as { response?: { status?: number } })?.response?.status;
      const message =
        status === 409
          ? "Este professor ainda não está pronto para receber pagamentos, ou o horário já foi reservado. Tente outro horário."
          : "Não foi possível iniciar o pagamento. Tente novamente.";
      Alert.alert("Erro", message);
    } finally {
      setBooking(false);
    }
  };

  if (loading) {
    return (
      <View style={[styles.centered, { backgroundColor: colors.background }]}>
        <ActivityIndicator color={colors.primary} size="large" />
      </View>
    );
  }

  if (!teacher) {
    return (
      <View style={[styles.centered, { backgroundColor: colors.background }]}>
        <Text style={{ color: colors.foreground }}>Professor não encontrado.</Text>
      </View>
    );
  }

  const allGradesLabel = teacher.grades?.length > 0 ? teacher.grades.join(", ") : null;
  const levelsLabel = teacher.educationLevels
    ?.map((l) => EDUCATION_LEVELS[l as EducationLevel]?.label)
    .filter(Boolean)
    .join(" • ");
  const initials = teacher.name
    .split(" ")
    .slice(0, 2)
    .map((n) => n[0])
    .join("")
    .toUpperCase();
  // Display rating/price from the server's Postgres aggregate (the same source
  // the server charges from) so the shown price always matches checkout; fall
  // back to the mirrored Firestore values until the reviews query resolves.
  const ratingAvg = reviewsQuery.data?.ratingAvg ?? teacher.rating ?? 0;
  const reviewCount = reviewsQuery.data?.reviewCount ?? teacher.reviewCount ?? 0;

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScrollView showsVerticalScrollIndicator={false}>
        <LinearGradient
          colors={["#1D4ED8", "#2563EB", "#3B82F6"]}
          style={[styles.heroGradient, { paddingTop: insets.top + (Platform.OS === "web" ? 67 : 0) + 16 }]}
        >
          <TouchableOpacity style={styles.backBtn} onPress={() => router.back()}>
            <Feather name="arrow-left" size={22} color="#FFFFFF" />
          </TouchableOpacity>
          <View style={styles.heroContent}>
            {teacher.photoUrl ? (
              <ExpoImage
                source={{ uri: teacher.photoUrl }}
                style={styles.avatar}
                contentFit="cover"
                transition={150}
              />
            ) : (
              <View style={styles.avatar}>
                <Text style={styles.avatarText}>{initials}</Text>
              </View>
            )}
            <Text style={styles.teacherName}>{teacher.name}</Text>
            <View style={styles.ratingRow}>
              <RatingPill
                rating={ratingAvg}
                reviewCount={reviewCount}
                size={15}
                onDark
              />
            </View>
            <Text style={styles.price}>R$ {calculatePriceReais(ratingAvg).toFixed(0)}/hora</Text>
          </View>
        </LinearGradient>

        <View style={styles.content}>
          <DetailSection title="Matérias" colors={colors}>
            <View style={styles.tags}>
              {teacher.subjects.map((s) => (
                <View key={s} style={[styles.tag, { backgroundColor: colors.secondary }]}>
                  <Text style={[styles.tagText, { color: colors.primary }]}>{s}</Text>
                </View>
              ))}
            </View>
          </DetailSection>

          {(levelsLabel || allGradesLabel) && (
            <DetailSection title="Nível de ensino" colors={colors}>
              {levelsLabel ? (
                <View style={[styles.infoBox, { backgroundColor: colors.secondary }]}>
                  <Feather name="layers" size={15} color={colors.primary} />
                  <Text style={[styles.infoText, { color: colors.foreground }]}>{levelsLabel}</Text>
                </View>
              ) : null}
              {allGradesLabel ? (
                <Text style={[styles.gradesText, { color: colors.mutedForeground }]}>
                  {allGradesLabel}
                </Text>
              ) : null}
            </DetailSection>
          )}

          <DetailSection title="Sobre o professor" colors={colors}>
            <Text style={[styles.description, { color: colors.foreground }]}>
              {teacher.description || "Sem descrição disponível."}
            </Text>
          </DetailSection>

          <DetailSection title="Disponibilidade" colors={colors}>
            {Array.isArray(teacher.availability) && teacher.availability.some((d) => d.active) ? (
              <View style={styles.availList}>
                {(teacher.availability as DayAvailability[])
                  .filter((d) => d.active)
                  .map((d) => (
                    <View key={d.day} style={[styles.availRow, { backgroundColor: colors.muted }]}>
                      <Text style={[styles.availDay, { color: colors.foreground }]}>{d.day}</Text>
                      {d.slots.map((s, i) => (
                        <Text key={i} style={[styles.availTime, { color: colors.primary }]}>
                          {s.start}–{s.end}
                        </Text>
                      ))}
                    </View>
                  ))}
              </View>
            ) : (
              <View style={[styles.infoBox, { backgroundColor: colors.muted }]}>
                <Feather name="clock" size={15} color={colors.mutedForeground} />
                <Text style={[styles.infoText, { color: colors.mutedForeground }]}>A combinar</Text>
              </View>
            )}
          </DetailSection>

          {reviews.length > 0 && (
            <DetailSection title="Avaliações" colors={colors}>
              <View style={styles.reviewList}>
                {reviews.map((r) => (
                  <View key={r.id} style={[styles.reviewCard, { backgroundColor: colors.muted }]}>
                    <View style={styles.reviewHeader}>
                      <Text style={[styles.reviewName, { color: colors.foreground }]}>{r.parentName}</Text>
                      <StarsDisplay rating={r.rating} size={13} />
                    </View>
                    {r.comment ? (
                      <Text style={[styles.reviewComment, { color: colors.foreground }]}>{r.comment}</Text>
                    ) : null}
                    <Text style={[styles.reviewDate, { color: colors.mutedForeground }]}>
                      {new Date(r.createdAt).toLocaleDateString("pt-BR", { day: "numeric", month: "short", year: "numeric" })}
                    </Text>
                  </View>
                ))}
              </View>
            </DetailSection>
          )}
        </View>
      </ScrollView>

      {user?.role === "parent" && (
        <View style={[styles.footer, { paddingBottom: insets.bottom + (Platform.OS === "web" ? 34 : 0) + 16, backgroundColor: colors.card, borderTopColor: colors.border }]}>
          <TouchableOpacity
            style={[styles.bookBtn, { backgroundColor: colors.accent }]}
            onPress={openModal}
            activeOpacity={0.85}
          >
            <Feather name="calendar" size={20} color="#FFFFFF" />
            <Text style={styles.bookBtnText}>Agendar aula</Text>
          </TouchableOpacity>
        </View>
      )}

      <Modal visible={showModal} transparent animationType="slide">
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={{ flex: 1 }}>
          <TouchableOpacity style={styles.overlay} activeOpacity={1} onPress={() => setShowModal(false)} />
          <View style={[styles.sheet, { backgroundColor: colors.card, paddingBottom: insets.bottom + 24 }]}>
            <View style={[styles.sheetHandle, { backgroundColor: colors.border }]} />
            <View style={styles.sheetTitleRow}>
              <Text style={[styles.sheetTitle, { color: colors.foreground }]}>Agendar aula</Text>
              <TouchableOpacity onPress={() => setShowModal(false)}>
                <Feather name="x" size={22} color={colors.mutedForeground} />
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              <View style={{ gap: 16 }}>
                <View style={{ gap: 8 }}>
                  <Text style={[styles.sheetLabel, { color: colors.mutedForeground }]}>Matéria</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                    <View style={styles.chipRow}>
                      {teacher.subjects.map((s) => {
                        const sel = selectedSubject === s;
                        return (
                          <TouchableOpacity
                            key={s}
                            style={[styles.subjectChip, { backgroundColor: sel ? colors.primary : colors.secondary, borderColor: sel ? colors.primary : colors.border }]}
                            onPress={() => setSelectedSubject(s)}
                          >
                            <Text style={[styles.subjectChipText, { color: sel ? "#FFFFFF" : colors.foreground }]}>{s}</Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </ScrollView>
                </View>

                <View style={{ gap: 8 }}>
                  <Text style={[styles.sheetLabel, { color: colors.mutedForeground }]}>Conteúdo / assunto específico</Text>
                  <TextInput
                    style={[styles.notesInput, { borderColor: colors.border, backgroundColor: colors.muted, color: colors.foreground }]}
                    placeholder="Ex: Frações, Equações do 2º grau, Leis de Newton..."
                    placeholderTextColor={colors.mutedForeground}
                    value={content}
                    onChangeText={setContent}
                    multiline
                    numberOfLines={2}
                  />
                </View>

                <View style={{ gap: 8 }}>
                  <Text style={[styles.sheetLabel, { color: colors.mutedForeground }]}>Data da aula</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                    <View style={styles.chipRow}>
                      {calendarDays.map((d) => {
                        const sel = selectedDate?.toDateString() === d.toDateString();
                        return (
                          <TouchableOpacity
                            key={d.toISOString()}
                            style={[styles.dateChip, { backgroundColor: sel ? colors.primary : colors.muted, borderColor: sel ? colors.primary : colors.border }]}
                            onPress={() => { setSelectedDate(d); setSelectedTime(""); }}
                          >
                            <Text style={[styles.dateChipDay, { color: sel ? "rgba(255,255,255,0.8)" : colors.mutedForeground }]}>
                              {getDayName(d)}
                            </Text>
                            <Text style={[styles.dateChipNum, { color: sel ? "#FFFFFF" : colors.foreground }]}>
                              {d.getDate()}
                            </Text>
                            <Text style={[styles.dateChipMonth, { color: sel ? "rgba(255,255,255,0.8)" : colors.mutedForeground }]}>
                              {d.toLocaleString("pt-BR", { month: "short" }).replace(".", "")}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </ScrollView>
                </View>

                {selectedDate && (
                  <View style={{ gap: 8 }}>
                    <Text style={[styles.sheetLabel, { color: colors.mutedForeground }]}>Horário</Text>
                    {availableSlots.length > 0 ? (
                      <View style={styles.timeGrid}>
                        {availableSlots.map((t) => {
                          const sel = selectedTime === t;
                          return (
                            <TouchableOpacity
                              key={t}
                              style={[styles.timeChip, { backgroundColor: sel ? colors.accent : colors.muted, borderColor: sel ? colors.accent : colors.border }]}
                              onPress={() => setSelectedTime(t)}
                            >
                              <Text style={[styles.timeChipText, { color: sel ? "#FFFFFF" : colors.foreground }]}>{t}</Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    ) : (
                      <Text style={[styles.noSlots, { color: colors.mutedForeground }]}>
                        Professor sem horários configurados para este dia. Tente outra data.
                      </Text>
                    )}
                  </View>
                )}

                <View style={{ gap: 8 }}>
                  <Text style={[styles.sheetLabel, { color: colors.mutedForeground }]}>Observações (opcional)</Text>
                  <TextInput
                    style={[styles.notesInput, { borderColor: colors.border, backgroundColor: colors.muted, color: colors.foreground }]}
                    placeholder="Ex: Prefiro aulas de 2h, tenho dificuldade com..."
                    placeholderTextColor={colors.mutedForeground}
                    value={notes}
                    onChangeText={setNotes}
                    multiline
                    numberOfLines={2}
                  />
                </View>

                <TouchableOpacity
                  style={[styles.confirmBtn, { backgroundColor: colors.primary }]}
                  onPress={handleBook}
                  disabled={booking}
                  activeOpacity={0.85}
                >
                  {booking ? (
                    <ActivityIndicator color="#fff" />
                  ) : (
                    <>
                      <Feather name="credit-card" size={18} color="#FFFFFF" />
                      <Text style={styles.confirmBtnText}>
                        Pagar e solicitar aula
                      </Text>
                    </>
                  )}
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

function DetailSection({ title, children, colors }: { title: string; children: React.ReactNode; colors: any }) {
  return (
    <View style={styles.section}>
      <Text style={[styles.sectionTitle, { color: colors.foreground }]}>{title}</Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  centered: { flex: 1, alignItems: "center", justifyContent: "center" },
  heroGradient: { paddingHorizontal: 20, paddingBottom: 32 },
  backBtn: { width: 40, height: 40, justifyContent: "center", marginBottom: 16 },
  heroContent: { alignItems: "center", gap: 8 },
  avatar: { width: 80, height: 80, borderRadius: 40, backgroundColor: "rgba(255,255,255,0.2)", alignItems: "center", justifyContent: "center", marginBottom: 4 },
  avatarText: { fontSize: 28, fontWeight: "700", fontFamily: "Inter_700Bold", color: "#FFFFFF" },
  teacherName: { fontSize: 22, fontWeight: "700", fontFamily: "Inter_700Bold", color: "#FFFFFF" },
  ratingRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  ratingText: { fontSize: 13, color: "rgba(255,255,255,0.9)", fontFamily: "Inter_400Regular" },
  price: { fontSize: 20, fontWeight: "800", fontFamily: "Inter_700Bold", color: "#FFFFFF", marginTop: 4 },
  content: { padding: 20, gap: 24 },
  section: { gap: 12 },
  sectionTitle: { fontSize: 17, fontWeight: "700", fontFamily: "Inter_700Bold" },
  tags: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  tag: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 100 },
  tagText: { fontSize: 13, fontWeight: "600", fontFamily: "Inter_600SemiBold" },
  infoBox: { flexDirection: "row", alignItems: "center", gap: 8, padding: 12, borderRadius: 10 },
  infoText: { fontSize: 14, fontFamily: "Inter_400Regular", flex: 1 },
  gradesText: { fontSize: 13, fontFamily: "Inter_400Regular" },
  reviewList: { gap: 10 },
  reviewCard: { padding: 14, borderRadius: 12, gap: 6 },
  reviewHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  reviewName: { fontSize: 14, fontWeight: "600", fontFamily: "Inter_600SemiBold" },
  reviewComment: { fontSize: 14, fontFamily: "Inter_400Regular", lineHeight: 20 },
  reviewDate: { fontSize: 12, fontFamily: "Inter_400Regular" },
  description: { fontSize: 15, fontFamily: "Inter_400Regular", lineHeight: 24 },
  availList: { gap: 6 },
  availRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: 14, paddingVertical: 10, borderRadius: 10, gap: 12 },
  availDay: { fontSize: 14, fontWeight: "600", fontFamily: "Inter_600SemiBold", width: 70 },
  availTime: { fontSize: 13, fontFamily: "Inter_500Medium" },
  footer: { paddingHorizontal: 20, paddingTop: 16, borderTopWidth: 1 },
  bookBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10, paddingVertical: 18, borderRadius: 16 },
  bookBtnText: { fontSize: 17, fontWeight: "700", fontFamily: "Inter_700Bold", color: "#FFFFFF" },
  overlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.4)" },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 24, gap: 16, maxHeight: "85%" },
  sheetHandle: { width: 40, height: 4, borderRadius: 2, alignSelf: "center", marginBottom: 4 },
  sheetTitleRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  sheetTitle: { fontSize: 20, fontWeight: "700", fontFamily: "Inter_700Bold" },
  sheetLabel: { fontSize: 13, fontFamily: "Inter_500Medium" },
  chipRow: { flexDirection: "row", gap: 8 },
  subjectChip: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 100, borderWidth: 1 },
  subjectChipText: { fontSize: 14, fontWeight: "600", fontFamily: "Inter_600SemiBold" },
  dateChip: { alignItems: "center", paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12, borderWidth: 1, minWidth: 52 },
  dateChipDay: { fontSize: 10, fontFamily: "Inter_500Medium" },
  dateChipNum: { fontSize: 18, fontWeight: "700", fontFamily: "Inter_700Bold" },
  dateChipMonth: { fontSize: 10, fontFamily: "Inter_500Medium" },
  timeGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  timeChip: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 10, borderWidth: 1 },
  timeChipText: { fontSize: 14, fontWeight: "600", fontFamily: "Inter_600SemiBold" },
  noSlots: { fontSize: 13, fontFamily: "Inter_400Regular", textAlign: "center", paddingVertical: 12 },
  notesInput: { borderWidth: 1, borderRadius: 12, padding: 14, fontSize: 14, fontFamily: "Inter_400Regular", textAlignVertical: "top", minHeight: 72 },
  confirmBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingVertical: 16, borderRadius: 14 },
  confirmBtnText: { fontSize: 16, fontWeight: "700", fontFamily: "Inter_600SemiBold", color: "#FFFFFF" },
});

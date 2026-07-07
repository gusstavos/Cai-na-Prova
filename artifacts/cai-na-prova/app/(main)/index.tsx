import { Feather } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { Image as ExpoImage } from "expo-image";
import { router } from "expo-router";
import {
  collection,
  getDocs,
  query,
  where,
} from "firebase/firestore";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Image,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import Animated, {
  FadeInDown,
  FadeInRight,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useQueries } from "@tanstack/react-query";
import {
  getGetTeacherRatingsQueryKey,
  getGetTeacherRatingsQueryOptions,
  getGetTeacherReviewsQueryKey,
  useGetTeacherReviews,
} from "@workspace/api-client-react";
import { calculatePriceReais } from "@workspace/pricing";

import { RatingPill, StarsDisplay } from "@/components/StarRating";
import { useAuth } from "@/context/AuthContext";
import { useColors } from "@/hooks/useColors";
import { db } from "@/lib/firebase";
import { Booking, SUBJECTS, Teacher } from "@/types";

/**
 * Start timestamp of a booking. Date/time are Brazil local wall-clock values and
 * Brazil has no DST, so a fixed -03:00 offset is correct on any device timezone.
 */
function lessonStartMs(b: Booking): number {
  if (!b.date || !b.time) return Number.NaN;
  return new Date(`${b.date}T${b.time}:00-03:00`).getTime();
}

/**
 * Max teacher ids per batch ratings request. Kept below the server's hard cap
 * (100) so a large roster is fetched in several bounded requests instead of one
 * ever-growing URL/query.
 */
const RATINGS_CHUNK_SIZE = 50;

export default function HomeScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();

  const [selectedSubject, setSelectedSubject] = useState<string | null>(null);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const fetchTeachers = useCallback(async () => {
    try {
      let q = query(collection(db, "teachers"));
      if (selectedSubject) {
        q = query(
          collection(db, "teachers"),
          where("subjects", "array-contains", selectedSubject)
        );
      }
      const snap = await getDocs(q);
      const data = snap.docs.map((d) => ({ uid: d.id, ...d.data() } as Teacher));
      setTeachers(data);
    } catch {
      setTeachers([]);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [selectedSubject]);

  useEffect(() => {
    setLoading(true);
    fetchTeachers();
  }, [fetchTeachers]);

  const idChunks = React.useMemo(() => {
    const chunks: string[][] = [];
    for (let i = 0; i < teachers.length; i += RATINGS_CHUNK_SIZE) {
      chunks.push(
        teachers.slice(i, i + RATINGS_CHUNK_SIZE).map((t) => t.uid),
      );
    }
    return chunks;
  }, [teachers]);

  const ratingsQueries = useQueries({
    queries: idChunks.map((chunk) => {
      const ids = chunk.join(",");
      return getGetTeacherRatingsQueryOptions(
        { ids },
        {
          query: {
            enabled: ids.length > 0,
            queryKey: getGetTeacherRatingsQueryKey({ ids }),
          },
        },
      );
    }),
  });

  const ratingsById = React.useMemo(() => {
    const map = new Map<string, { ratingAvg: number; reviewCount: number }>();
    for (const q of ratingsQueries) {
      for (const r of q.data?.ratings ?? []) {
        map.set(r.teacherId, {
          ratingAvg: r.ratingAvg,
          reviewCount: r.reviewCount,
        });
      }
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ratingsQueries.map((q) => q.dataUpdatedAt).join(",")]);

  const onRefresh = () => {
    setRefreshing(true);
    fetchTeachers();
    ratingsQueries.forEach((q) => q.refetch());
  };

  const isTeacher = user?.role === "teacher";

  if (isTeacher) {
    return <TeacherHomeScreen colors={colors} insets={insets} user={user} />;
  }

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
        <View>
          <Text style={[styles.greeting, { color: colors.mutedForeground }]}>
            Ola, {user?.name?.split(" ")[0] ?? "Responsavel"}
          </Text>
          <Text style={[styles.headingTitle, { color: colors.foreground }]}>
            Encontre professores
          </Text>
        </View>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.subjects}
        style={{ flexGrow: 0 }}
      >
        <SubjectChip
          colors={colors}
          label="Todos"
          selected={selectedSubject === null}
          onPress={() => {
            setSelectedSubject(null);
            Haptics.selectionAsync();
          }}
        />
        {SUBJECTS.map((s) => (
          <SubjectChip
            key={s}
            colors={colors}
            label={s}
            selected={selectedSubject === s}
            onPress={() => {
              setSelectedSubject(s === selectedSubject ? null : s);
              Haptics.selectionAsync();
            }}
          />
        ))}
      </ScrollView>

      {loading ? (
        <View style={styles.centered}>
          <ActivityIndicator color={colors.primary} size="large" />
        </View>
      ) : teachers.length === 0 ? (
        <View style={styles.centered}>
          <Feather name="users" size={48} color={colors.mutedForeground} />
          <Text style={[styles.emptyTitle, { color: colors.foreground }]}>
            Nenhum professor encontrado
          </Text>
          <Text style={[styles.emptyText, { color: colors.mutedForeground }]}>
            Tente outra materia ou volte mais tarde
          </Text>
        </View>
      ) : (
        <FlatList
          data={teachers}
          keyExtractor={(item) => item.uid}
          contentContainerStyle={[
            styles.list,
            { paddingBottom: insets.bottom + 100 },
          ]}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={colors.primary}
            />
          }
          renderItem={({ item, index }) => (
            <Animated.View entering={FadeInDown.delay(index * 60).springify()}>
              <TeacherCard
                teacher={item}
                ratingOverride={ratingsById.get(item.uid)?.ratingAvg}
                reviewCountOverride={ratingsById.get(item.uid)?.reviewCount}
                colors={colors}
                onPress={() => router.push(`/teacher/${item.uid}`)}
              />
            </Animated.View>
          )}
        />
      )}
    </View>
  );
}

function TeacherHomeScreen({
  colors,
  insets,
  user,
}: {
  colors: any;
  insets: any;
  user: any;
}) {
  const reviewsQuery = useGetTeacherReviews(user?.uid ?? "", {
    query: {
      queryKey: getGetTeacherReviewsQueryKey(user?.uid ?? ""),
      enabled: !!user?.uid,
    },
  });
  const ratingAvg = reviewsQuery.data?.ratingAvg ?? 0;
  const reviewCount = reviewsQuery.data?.reviewCount ?? 0;
  const reviews = reviewsQuery.data?.reviews ?? [];

  const [nextLesson, setNextLesson] = useState<Booking | null>(null);
  const [loadingNext, setLoadingNext] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadNextLesson = useCallback(async () => {
    if (!user?.uid) return;
    try {
      const snap = await getDocs(
        query(collection(db, "bookings"), where("teacherId", "==", user.uid)),
      );
      const now = Date.now();
      const upcoming = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as Booking)
        .filter(
          (b) =>
            (b.status === "confirmed" ||
              b.status === "awaiting_teacher_confirmation") &&
            !Number.isNaN(lessonStartMs(b)) &&
            lessonStartMs(b) > now,
        )
        .sort((a, b) => lessonStartMs(a) - lessonStartMs(b));
      setNextLesson(upcoming[0] ?? null);
    } catch {
      setNextLesson(null);
    } finally {
      setLoadingNext(false);
    }
  }, [user?.uid]);

  useEffect(() => {
    loadNextLesson();
  }, [loadNextLesson]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([loadNextLesson(), reviewsQuery.refetch()]);
    setRefreshing(false);
  }, [loadNextLesson, reviewsQuery]);

  const nextLessonDate = nextLesson?.date
    ? new Date(`${nextLesson.date}T00:00:00-03:00`).toLocaleDateString("pt-BR", {
        weekday: "long",
        day: "numeric",
        month: "long",
      })
    : null;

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
        <View>
          <Text style={[styles.greeting, { color: colors.mutedForeground }]}>
            Ola, Prof. {user?.name?.split(" ")[0] ?? "Professor"}
          </Text>
          <Text style={[styles.headingTitle, { color: colors.foreground }]}>
            Seu painel
          </Text>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={{ padding: 20, gap: 16 }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        }
      >
        <View
          style={[
            styles.summaryCard,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <View style={styles.summaryHeader}>
            <Text style={[styles.summaryName, { color: colors.foreground }]}>
              {user?.name ?? "Professor"}
            </Text>
            <RatingPill rating={ratingAvg} reviewCount={reviewCount} size={14} />
          </View>
          <Text style={[styles.summaryMeta, { color: colors.mutedForeground }]}>
            {reviewCount > 0
              ? `Sua média com base em ${reviewCount} ${reviewCount === 1 ? "avaliação" : "avaliações"}`
              : "Você ainda não recebeu avaliações dos alunos"}
          </Text>
        </View>

        <View
          style={[
            styles.nextLessonCard,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <View style={styles.nextLessonTop}>
            <Feather name="clock" size={16} color={colors.primary} />
            <Text style={[styles.sectionLabel, { color: colors.mutedForeground }]}>
              Próxima aula
            </Text>
          </View>
          {loadingNext ? (
            <ActivityIndicator color={colors.primary} style={{ marginTop: 12 }} />
          ) : nextLesson ? (
            <View style={{ gap: 6, marginTop: 8 }}>
              <Text style={[styles.nextLessonStudent, { color: colors.foreground }]}>
                {nextLesson.parentName}
              </Text>
              <Text style={[styles.nextLessonSubject, { color: colors.primary }]}>
                {nextLesson.subject}
              </Text>
              <View style={styles.nextLessonWhen}>
                <Feather name="calendar" size={13} color={colors.mutedForeground} />
                <Text style={[styles.nextLessonWhenText, { color: colors.mutedForeground }]}>
                  {nextLessonDate} · {nextLesson.time}
                </Text>
              </View>
              {nextLesson.status === "awaiting_teacher_confirmation" && (
                <Text style={[styles.nextLessonPending, { color: colors.accent }]}>
                  Aguardando sua confirmação
                </Text>
              )}
            </View>
          ) : (
            <Text style={[styles.emptyText, { color: colors.mutedForeground }]}>
              Nenhuma aula agendada
            </Text>
          )}
        </View>

        <TouchableOpacity
          style={[styles.actionCard, { backgroundColor: colors.primary }]}
          onPress={() => router.push("/teacher/setup")}
          activeOpacity={0.85}
        >
          <Feather name="edit-3" size={24} color="#FFFFFF" />
          <View style={{ flex: 1 }}>
            <Text style={styles.actionTitle}>Editar perfil</Text>
            <Text style={styles.actionSubtitle}>
              Atualize suas materias e disponibilidade
            </Text>
          </View>
          <Feather name="chevron-right" size={20} color="#FFFFFF" />
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.actionCard,
            { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border },
          ]}
          onPress={() => router.push("/(main)/bookings")}
          activeOpacity={0.85}
        >
          <Feather name="calendar" size={24} color={colors.primary} />
          <View style={{ flex: 1 }}>
            <Text style={[styles.actionTitle, { color: colors.foreground }]}>
              Ver agendamentos
            </Text>
            <Text style={[styles.actionSubtitle, { color: colors.mutedForeground }]}>
              Veja as solicitacoes de aula
            </Text>
          </View>
          <Feather name="chevron-right" size={20} color={colors.mutedForeground} />
        </TouchableOpacity>

        <View style={{ gap: 12, marginTop: 4 }}>
          <Text style={[styles.reviewsHeading, { color: colors.foreground }]}>
            Avaliações dos alunos
          </Text>
          {reviews.length > 0 ? (
            reviews.map((r) => (
              <View
                key={r.id}
                style={[
                  styles.reviewCard,
                  { backgroundColor: colors.card, borderColor: colors.border },
                ]}
              >
                <View style={styles.reviewHeader}>
                  <Text style={[styles.reviewName, { color: colors.foreground }]}>
                    {r.parentName}
                  </Text>
                  <StarsDisplay rating={r.rating} size={13} />
                </View>
                {r.comment ? (
                  <Text style={[styles.reviewComment, { color: colors.foreground }]}>
                    {r.comment}
                  </Text>
                ) : null}
                <Text style={[styles.reviewDate, { color: colors.mutedForeground }]}>
                  {new Date(r.createdAt).toLocaleDateString("pt-BR", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })}
                </Text>
              </View>
            ))
          ) : (
            <View
              style={[
                styles.reviewEmpty,
                { backgroundColor: colors.muted, borderColor: colors.border },
              ]}
            >
              <Feather name="message-square" size={20} color={colors.mutedForeground} />
              <Text style={[styles.emptyText, { color: colors.mutedForeground }]}>
                Quando os alunos avaliarem suas aulas, os comentários aparecerão aqui.
              </Text>
            </View>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

function SubjectChip({
  colors,
  label,
  selected,
  onPress,
}: {
  colors: any;
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <TouchableOpacity
      style={[
        styles.chip,
        {
          backgroundColor: selected ? colors.primary : colors.card,
          borderColor: selected ? colors.primary : colors.border,
        },
      ]}
      onPress={onPress}
      activeOpacity={0.8}
    >
      <Text
        style={[
          styles.chipText,
          { color: selected ? "#FFFFFF" : colors.foreground },
        ]}
      >
        {label}
      </Text>
    </TouchableOpacity>
  );
}

function TeacherCard({
  teacher,
  ratingOverride,
  reviewCountOverride,
  colors,
  onPress,
}: {
  teacher: Teacher;
  ratingOverride?: number;
  reviewCountOverride?: number;
  colors: any;
  onPress: () => void;
}) {
  const rating = ratingOverride ?? teacher.rating ?? 0;
  const reviewCount = reviewCountOverride ?? teacher.reviewCount ?? 0;
  const initials = teacher.name
    .split(" ")
    .slice(0, 2)
    .map((n) => n[0])
    .join("")
    .toUpperCase();
  return (
    <TouchableOpacity
      style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}
      onPress={onPress}
      activeOpacity={0.85}
    >
      {teacher.photoUrl ? (
        <ExpoImage
          source={{ uri: teacher.photoUrl }}
          style={styles.avatar}
          contentFit="cover"
          transition={150}
        />
      ) : (
        <View style={[styles.avatar, { backgroundColor: colors.secondary }]}>
          <Text style={[styles.avatarText, { color: colors.primary }]}>
            {initials}
          </Text>
        </View>
      )}

      <View style={{ flex: 1, gap: 4 }}>
        <Text style={[styles.teacherName, { color: colors.foreground }]}>
          {teacher.name}
        </Text>
        <View style={styles.tags}>
          {teacher.subjects.slice(0, 2).map((s) => (
            <View
              key={s}
              style={[styles.tag, { backgroundColor: colors.secondary }]}
            >
              <Text style={[styles.tagText, { color: colors.primary }]}>{s}</Text>
            </View>
          ))}
          {teacher.subjects.length > 2 && (
            <View style={[styles.tag, { backgroundColor: colors.muted }]}>
              <Text style={[styles.tagText, { color: colors.mutedForeground }]}>
                +{teacher.subjects.length - 2}
              </Text>
            </View>
          )}
        </View>

        <View style={styles.cardFooter}>
          <RatingPill rating={rating} reviewCount={reviewCount} size={13} />
          <Text style={[styles.price, { color: colors.primary }]}>
            R$ {calculatePriceReais(rating).toFixed(0)}/h
          </Text>
        </View>
      </View>

      <Feather name="chevron-right" size={20} color={colors.mutedForeground} />
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    paddingHorizontal: 20,
    paddingBottom: 16,
    borderBottomWidth: 1,
  },
  greeting: {
    fontSize: 13,
    fontFamily: "Inter_400Regular",
    marginBottom: 2,
  },
  headingTitle: {
    fontSize: 24,
    fontWeight: "700",
    fontFamily: "Inter_700Bold",
    letterSpacing: -0.5,
  },
  subjects: {
    paddingHorizontal: 20,
    paddingVertical: 14,
    gap: 8,
    flexDirection: "row",
  },
  chip: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 100,
    borderWidth: 1,
  },
  chipText: {
    fontSize: 13,
    fontWeight: "600",
    fontFamily: "Inter_600SemiBold",
  },
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    paddingHorizontal: 40,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: "600",
    fontFamily: "Inter_600SemiBold",
    textAlign: "center",
  },
  emptyText: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    textAlign: "center",
  },
  list: {
    paddingHorizontal: 20,
    paddingTop: 8,
    gap: 12,
  },
  card: {
    borderRadius: 16,
    padding: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    borderWidth: 1,
    shadowColor: "#000",
    shadowOpacity: 0.04,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  avatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: {
    fontSize: 18,
    fontWeight: "700",
    fontFamily: "Inter_700Bold",
  },
  teacherName: {
    fontSize: 16,
    fontWeight: "600",
    fontFamily: "Inter_600SemiBold",
  },
  tags: {
    flexDirection: "row",
    gap: 6,
    flexWrap: "wrap",
  },
  tag: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  tagText: {
    fontSize: 11,
    fontWeight: "600",
    fontFamily: "Inter_600SemiBold",
  },
  cardFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 4,
  },
  price: {
    fontSize: 15,
    fontWeight: "700",
    fontFamily: "Inter_700Bold",
  },
  summaryCard: {
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    gap: 6,
  },
  summaryHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  summaryName: {
    fontSize: 16,
    fontWeight: "700",
    fontFamily: "Inter_700Bold",
    flex: 1,
  },
  summaryMeta: {
    fontSize: 13,
    fontFamily: "Inter_400Regular",
  },
  nextLessonCard: {
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
  },
  nextLessonTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: "600",
    fontFamily: "Inter_600SemiBold",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  nextLessonStudent: {
    fontSize: 17,
    fontWeight: "700",
    fontFamily: "Inter_700Bold",
  },
  nextLessonSubject: {
    fontSize: 14,
    fontWeight: "600",
    fontFamily: "Inter_600SemiBold",
  },
  nextLessonWhen: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 2,
  },
  nextLessonWhenText: {
    fontSize: 13,
    fontFamily: "Inter_400Regular",
    textTransform: "capitalize",
  },
  nextLessonPending: {
    fontSize: 13,
    fontWeight: "600",
    fontFamily: "Inter_600SemiBold",
    marginTop: 2,
  },
  reviewsHeading: {
    fontSize: 17,
    fontWeight: "700",
    fontFamily: "Inter_700Bold",
  },
  reviewCard: {
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    gap: 6,
  },
  reviewHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  reviewName: {
    fontSize: 14,
    fontWeight: "600",
    fontFamily: "Inter_600SemiBold",
  },
  reviewComment: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    lineHeight: 20,
  },
  reviewDate: {
    fontSize: 12,
    fontFamily: "Inter_400Regular",
  },
  reviewEmpty: {
    borderRadius: 14,
    padding: 20,
    borderWidth: 1,
    alignItems: "center",
    gap: 8,
  },
  actionCard: {
    borderRadius: 16,
    padding: 20,
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
  },
  actionTitle: {
    fontSize: 16,
    fontWeight: "700",
    fontFamily: "Inter_700Bold",
    color: "#FFFFFF",
  },
  actionSubtitle: {
    fontSize: 13,
    fontFamily: "Inter_400Regular",
    color: "rgba(255,255,255,0.8)",
    marginTop: 2,
  },
});

import { Feather } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import { doc, getDoc, setDoc } from "firebase/firestore";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAuth } from "@/context/AuthContext";
import { useColors } from "@/hooks/useColors";
import { db } from "@/lib/firebase";
import {
  DayAvailability,
  EDUCATION_LEVELS,
  EducationLevel,
  SUBJECTS,
  Teacher,
  WEEKDAYS,
  defaultAvailability,
} from "@/types";

const TIME_OPTIONS = [
  "06:00", "07:00", "08:00", "09:00", "10:00", "11:00",
  "12:00", "13:00", "14:00", "15:00", "16:00", "17:00",
  "18:00", "19:00", "20:00", "21:00", "22:00",
];

export default function TeacherSetupScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();

  const [name, setName] = useState(user?.name ?? "");
  const [selectedSubjects, setSelectedSubjects] = useState<string[]>([]);
  const [educationLevels, setEducationLevels] = useState<EducationLevel[]>([]);
  const [grades, setGrades] = useState<string[]>([]);
  const [description, setDescription] = useState("");
  const [availability, setAvailability] = useState<DayAvailability[]>(defaultAvailability());
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [expandedDay, setExpandedDay] = useState<string | null>(null);

  useEffect(() => {
    const load = async () => {
      if (!user) return;
      try {
        const snap = await getDoc(doc(db, "teachers", user.uid));
        if (snap.exists()) {
          const data = snap.data() as Teacher;
          setName(data.name);
          setSelectedSubjects(data.subjects ?? []);
          setEducationLevels(data.educationLevels ?? []);
          setGrades(data.grades ?? []);
          setDescription(data.description ?? "");
          if (Array.isArray(data.availability) && data.availability.length > 0) {
            setAvailability(data.availability as DayAvailability[]);
          }
        }
      } catch {
        //
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [user]);

  const toggleSubject = (s: string) => {
    Haptics.selectionAsync();
    setSelectedSubjects((p) => (p.includes(s) ? p.filter((x) => x !== s) : [...p, s]));
  };

  const toggleLevel = (level: EducationLevel) => {
    Haptics.selectionAsync();
    setEducationLevels((p) => {
      if (p.includes(level)) {
        const removed = p.filter((x) => x !== level);
        const removedGrades = EDUCATION_LEVELS[level].grades;
        setGrades((g) => g.filter((gr) => !removedGrades.includes(gr)));
        return removed;
      }
      return [...p, level];
    });
  };

  const toggleGrade = (grade: string) => {
    Haptics.selectionAsync();
    setGrades((p) => (p.includes(grade) ? p.filter((x) => x !== grade) : [...p, grade]));
  };

  const toggleDay = (day: string) => {
    Haptics.selectionAsync();
    setAvailability((prev) =>
      prev.map((d) => (d.day === day ? { ...d, active: !d.active } : d))
    );
  };

  const updateSlotTime = (
    day: string,
    slotIndex: number,
    field: "start" | "end",
    value: string
  ) => {
    setAvailability((prev) =>
      prev.map((d) => {
        if (d.day !== day) return d;
        const slots = d.slots.map((s, i) =>
          i === slotIndex ? { ...s, [field]: value } : s
        );
        return { ...d, slots };
      })
    );
  };

  const handleSave = async () => {
    if (!name.trim()) {
      Alert.alert("Atenção", "Informe seu nome.");
      return;
    }
    if (selectedSubjects.length === 0) {
      Alert.alert("Atenção", "Selecione pelo menos uma matéria.");
      return;
    }
    if (!description.trim()) {
      Alert.alert("Atenção", "Escreva uma descrição sobre você.");
      return;
    }

    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setSaving(true);
    try {
      const teacherData: Teacher = {
        uid: user!.uid,
        name: name.trim(),
        subjects: selectedSubjects,
        educationLevels,
        grades,
        description: description.trim(),
        availability,
      };
      // Carry over a profile photo uploaded before setup. The photo-upload flow
      // only writes `photoUrl` to the teachers doc when it already exists, so a
      // teacher who uploaded a photo before completing setup has it on their
      // users doc but not on their public card. Copy it across now.
      try {
        const userSnap = await getDoc(doc(db, "users", user!.uid));
        const existingPhotoUrl = userSnap.data()?.photoUrl as string | undefined;
        if (existingPhotoUrl) {
          teacherData.photoUrl = existingPhotoUrl;
        }
      } catch {
        //
      }
      await setDoc(doc(db, "teachers", user!.uid), teacherData, { merge: true });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert("Sucesso!", "Perfil salvo com sucesso.", [
        { text: "OK", onPress: () => router.back() },
      ]);
    } catch {
      Alert.alert("Erro", "Não foi possível salvar. Tente novamente.");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <View style={[styles.centered, { backgroundColor: colors.background }]}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  const allSelectedGrades = educationLevels.flatMap(
    (l) => EDUCATION_LEVELS[l].grades
  );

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
        <TouchableOpacity onPress={() => router.back()}>
          <Feather name="arrow-left" size={22} color={colors.foreground} />
        </TouchableOpacity>
        <Text style={[styles.title, { color: colors.foreground }]}>Meu perfil</Text>
        <TouchableOpacity
          onPress={handleSave}
          disabled={saving}
          style={[styles.saveBtn, { backgroundColor: colors.primary }]}
        >
          {saving ? (
            <ActivityIndicator color="#fff" size="small" />
          ) : (
            <Text style={styles.saveBtnText}>Salvar</Text>
          )}
        </TouchableOpacity>
      </View>

      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        style={{ flex: 1 }}
      >
        <ScrollView
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 40 }]}
          keyboardShouldPersistTaps="handled"
        >
          <SectionLabel colors={colors} label="Nome completo" />
          <View style={[styles.inputWrap, { borderColor: colors.border, backgroundColor: colors.muted }]}>
            <Feather name="user" size={18} color={colors.mutedForeground} />
            <TextInput
              style={[styles.input, { color: colors.foreground }]}
              placeholder="Seu nome"
              placeholderTextColor={colors.mutedForeground}
              value={name}
              onChangeText={setName}
              autoCapitalize="words"
            />
          </View>

          <SectionLabel colors={colors} label="Matérias que ensina" />
          <View style={styles.chipGrid}>
            {SUBJECTS.map((s) => {
              const sel = selectedSubjects.includes(s);
              return (
                <TouchableOpacity
                  key={s}
                  style={[styles.chip, { backgroundColor: sel ? colors.primary : colors.card, borderColor: sel ? colors.primary : colors.border }]}
                  onPress={() => toggleSubject(s)}
                  activeOpacity={0.8}
                >
                  <Text style={[styles.chipText, { color: sel ? "#FFFFFF" : colors.foreground }]}>{s}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <SectionLabel colors={colors} label="Nível de ensino" />
          <View style={styles.chipGrid}>
            {(Object.entries(EDUCATION_LEVELS) as [EducationLevel, { label: string; grades: string[] }][]).map(
              ([key, val]) => {
                const sel = educationLevels.includes(key);
                return (
                  <TouchableOpacity
                    key={key}
                    style={[styles.chip, { backgroundColor: sel ? colors.accent : colors.card, borderColor: sel ? colors.accent : colors.border }]}
                    onPress={() => toggleLevel(key)}
                    activeOpacity={0.8}
                  >
                    {sel && <Feather name="check" size={13} color="#FFFFFF" />}
                    <Text style={[styles.chipText, { color: sel ? "#FFFFFF" : colors.foreground }]}>{val.label}</Text>
                  </TouchableOpacity>
                );
              }
            )}
          </View>

          {educationLevels.length > 0 && (
            <>
              <SectionLabel colors={colors} label="Anos/séries atendidas" />
              {educationLevels.map((level) => (
                <View key={level} style={{ gap: 8, marginBottom: 8 }}>
                  <Text style={[styles.subLabel, { color: colors.mutedForeground }]}>
                    {EDUCATION_LEVELS[level].label}
                  </Text>
                  <View style={styles.chipGrid}>
                    {EDUCATION_LEVELS[level].grades.map((g) => {
                      const sel = grades.includes(g);
                      return (
                        <TouchableOpacity
                          key={g}
                          style={[styles.chipSm, { backgroundColor: sel ? colors.secondary : colors.card, borderColor: sel ? colors.primary : colors.border }]}
                          onPress={() => toggleGrade(g)}
                          activeOpacity={0.8}
                        >
                          <Text style={[styles.chipSmText, { color: sel ? colors.primary : colors.foreground }]}>{g}</Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              ))}
            </>
          )}

          <SectionLabel colors={colors} label="Preço da aula" />
          <View style={[styles.priceInfoCard, { backgroundColor: colors.secondary, borderColor: colors.border }]}>
            <Feather name="info" size={18} color={colors.primary} />
            <Text style={[styles.priceInfoText, { color: colors.foreground }]}>
              O valor é definido automaticamente: toda aula começa em R$ 60/hora e
              sobe conforme sua avaliação média ultrapassa 4,0 estrelas.
            </Text>
          </View>

          <SectionLabel colors={colors} label="Sobre você" />
          <TextInput
            style={[styles.textArea, { borderColor: colors.border, backgroundColor: colors.muted, color: colors.foreground }]}
            placeholder="Fale sobre sua formação, experiência e metodologia de ensino..."
            placeholderTextColor={colors.mutedForeground}
            value={description}
            onChangeText={setDescription}
            multiline
            numberOfLines={4}
          />

          <SectionLabel colors={colors} label="Disponibilidade semanal" />
          <Text style={[styles.hint, { color: colors.mutedForeground }]}>
            Ative os dias e defina os horários disponíveis
          </Text>

          {availability.map((dayData) => (
            <DayRow
              key={dayData.day}
              dayData={dayData}
              colors={colors}
              expanded={expandedDay === dayData.day}
              onToggleActive={() => toggleDay(dayData.day)}
              onToggleExpand={() =>
                setExpandedDay(expandedDay === dayData.day ? null : dayData.day)
              }
              onChangeStart={(value) => updateSlotTime(dayData.day, 0, "start", value)}
              onChangeEnd={(value) => updateSlotTime(dayData.day, 0, "end", value)}
            />
          ))}
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

function DayRow({
  dayData,
  colors,
  expanded,
  onToggleActive,
  onToggleExpand,
  onChangeStart,
  onChangeEnd,
}: {
  dayData: DayAvailability;
  colors: any;
  expanded: boolean;
  onToggleActive: () => void;
  onToggleExpand: () => void;
  onChangeStart: (v: string) => void;
  onChangeEnd: (v: string) => void;
}) {
  const slot = dayData.slots[0] ?? { start: "08:00", end: "18:00" };

  return (
    <View
      style={[
        styles.dayCard,
        {
          backgroundColor: dayData.active ? colors.card : colors.muted,
          borderColor: dayData.active ? colors.primary : colors.border,
        },
      ]}
    >
      <View style={styles.dayRow}>
        <TouchableOpacity
          style={[
            styles.dayToggle,
            { backgroundColor: dayData.active ? colors.primary : colors.border },
          ]}
          onPress={onToggleActive}
          activeOpacity={0.8}
        >
          {dayData.active && <Feather name="check" size={12} color="#fff" />}
        </TouchableOpacity>
        <Text
          style={[
            styles.dayName,
            { color: dayData.active ? colors.foreground : colors.mutedForeground },
          ]}
        >
          {dayData.day}
        </Text>
        {dayData.active && (
          <TouchableOpacity style={styles.dayEditBtn} onPress={onToggleExpand}>
            <Text style={[styles.dayTimePreview, { color: colors.primary }]}>
              {slot.start} – {slot.end}
            </Text>
            <Feather
              name={expanded ? "chevron-up" : "chevron-down"}
              size={14}
              color={colors.primary}
            />
          </TouchableOpacity>
        )}
      </View>

      {expanded && dayData.active && (
        <View style={styles.slotEditor}>
          <View style={styles.slotRow}>
            <View style={styles.slotField}>
              <Text style={[styles.slotLabel, { color: colors.mutedForeground }]}>Início</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View style={styles.timeChips}>
                  {TIME_OPTIONS.slice(0, -1).map((t) => {
                    const sel = slot.start === t;
                    return (
                      <TouchableOpacity
                        key={t}
                        style={[styles.timeChip, { backgroundColor: sel ? colors.primary : colors.muted, borderColor: sel ? colors.primary : colors.border }]}
                        onPress={() => onChangeStart(t)}
                      >
                        <Text style={[styles.timeChipText, { color: sel ? "#fff" : colors.foreground }]}>{t}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </ScrollView>
            </View>
          </View>
          <View style={styles.slotRow}>
            <View style={styles.slotField}>
              <Text style={[styles.slotLabel, { color: colors.mutedForeground }]}>Fim</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View style={styles.timeChips}>
                  {TIME_OPTIONS.slice(1).map((t) => {
                    const sel = slot.end === t;
                    return (
                      <TouchableOpacity
                        key={t}
                        style={[styles.timeChip, { backgroundColor: sel ? colors.primary : colors.muted, borderColor: sel ? colors.primary : colors.border }]}
                        onPress={() => onChangeEnd(t)}
                      >
                        <Text style={[styles.timeChipText, { color: sel ? "#fff" : colors.foreground }]}>{t}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </ScrollView>
            </View>
          </View>
        </View>
      )}
    </View>
  );
}

function SectionLabel({ colors, label }: { colors: any; label: string }) {
  return <Text style={[styles.label, { color: colors.foreground }]}>{label}</Text>;
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  centered: { flex: 1, alignItems: "center", justifyContent: "center" },
  header: {
    paddingHorizontal: 20, paddingBottom: 16, borderBottomWidth: 1,
    flexDirection: "row", alignItems: "center", gap: 12,
  },
  title: { flex: 1, fontSize: 20, fontWeight: "700", fontFamily: "Inter_700Bold" },
  saveBtn: { paddingHorizontal: 18, paddingVertical: 8, borderRadius: 10, minWidth: 70, alignItems: "center" },
  saveBtnText: { color: "#FFFFFF", fontSize: 15, fontWeight: "600", fontFamily: "Inter_600SemiBold" },
  content: { padding: 20, gap: 10 },
  label: { fontSize: 14, fontWeight: "600", fontFamily: "Inter_600SemiBold", marginTop: 10 },
  subLabel: { fontSize: 12, fontFamily: "Inter_500Medium" },
  hint: { fontSize: 12, fontFamily: "Inter_400Regular", marginTop: -6 },
  inputWrap: {
    flexDirection: "row", alignItems: "center", borderWidth: 1,
    borderRadius: 12, paddingHorizontal: 14, paddingVertical: 14, gap: 10,
  },
  input: { flex: 1, fontSize: 15, fontFamily: "Inter_400Regular" },
  priceInfoCard: { flexDirection: "row", alignItems: "flex-start", gap: 10, padding: 14, borderRadius: 12, borderWidth: 1 },
  priceInfoText: { flex: 1, fontSize: 13, fontFamily: "Inter_400Regular", lineHeight: 19 },
  chipGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 100, borderWidth: 1.5, flexDirection: "row", alignItems: "center", gap: 4 },
  chipText: { fontSize: 13, fontWeight: "600", fontFamily: "Inter_600SemiBold" },
  chipSm: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8, borderWidth: 1.5 },
  chipSmText: { fontSize: 12, fontWeight: "600", fontFamily: "Inter_600SemiBold" },
  textArea: { borderWidth: 1, borderRadius: 12, padding: 14, fontSize: 14, fontFamily: "Inter_400Regular", textAlignVertical: "top", minHeight: 100 },
  dayCard: { borderRadius: 14, borderWidth: 1.5, overflow: "hidden", marginBottom: 4 },
  dayRow: { flexDirection: "row", alignItems: "center", padding: 14, gap: 12 },
  dayToggle: { width: 22, height: 22, borderRadius: 6, alignItems: "center", justifyContent: "center" },
  dayName: { flex: 1, fontSize: 15, fontWeight: "500", fontFamily: "Inter_500Medium" },
  dayEditBtn: { flexDirection: "row", alignItems: "center", gap: 6 },
  dayTimePreview: { fontSize: 13, fontWeight: "600", fontFamily: "Inter_600SemiBold" },
  slotEditor: { paddingHorizontal: 14, paddingBottom: 14, gap: 10 },
  slotRow: { gap: 6 },
  slotField: { gap: 6 },
  slotLabel: { fontSize: 11, fontFamily: "Inter_500Medium" },
  timeChips: { flexDirection: "row", gap: 6 },
  timeChip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, borderWidth: 1 },
  timeChipText: { fontSize: 12, fontWeight: "600", fontFamily: "Inter_600SemiBold" },
});

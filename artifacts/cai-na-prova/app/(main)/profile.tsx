import { Feather } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { Image as ExpoImage } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { router } from "expo-router";
import { doc, getDoc, setDoc } from "firebase/firestore";
import { getDownloadURL, ref, uploadBytes } from "firebase/storage";
import React, { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  getGetStudentRatingQueryKey,
  useGetStudentRating,
} from "@workspace/api-client-react";

import { PaymentsOnboardingCard } from "@/components/PaymentsOnboardingCard";
import { RatingPill } from "@/components/StarRating";
import { useAuth } from "@/context/AuthContext";
import { useColors } from "@/hooks/useColors";
import { db, storage } from "@/lib/firebase";

export default function ProfileScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { user, logout } = useAuth();
  const [loggingOut, setLoggingOut] = useState(false);
  const [photoUrl, setPhotoUrl] = useState<string | undefined>(user?.photoUrl);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  const isParent = user?.role === "parent";
  const studentRatingQuery = useGetStudentRating(user?.uid ?? "", {
    query: {
      queryKey: getGetStudentRatingQueryKey(user?.uid ?? ""),
      enabled: !!user?.uid && isParent,
    },
  });
  const studentRatingAvg = studentRatingQuery.data?.ratingAvg ?? 0;
  const studentReviewCount = studentRatingQuery.data?.reviewCount ?? 0;

  const handlePickPhoto = async () => {
    if (!user) return;
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert(
          "Permissão necessária",
          "Permita o acesso às fotos para escolher uma imagem.",
        );
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.6,
      });
      if (result.canceled || !result.assets?.[0]) return;

      setUploadingPhoto(true);
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      const response = await fetch(result.assets[0].uri);
      const blob = await response.blob();
      const storageRef = ref(storage, `profilePhotos/${user.uid}/avatar.jpg`);
      await uploadBytes(storageRef, blob, { contentType: "image/jpeg" });
      const url = await getDownloadURL(storageRef);

      await setDoc(doc(db, "users", user.uid), { photoUrl: url }, { merge: true });
      if (user.role === "teacher") {
        // Only attach the photo to the public teacher card if the teacher has
        // already completed setup. Writing to a non-existent teacher doc would
        // create a partial record (missing name/subjects) that breaks the
        // marketplace listing.
        const teacherRef = doc(db, "teachers", user.uid);
        const teacherSnap = await getDoc(teacherRef);
        if (teacherSnap.exists()) {
          await setDoc(teacherRef, { photoUrl: url }, { merge: true });
        }
      }
      setPhotoUrl(url);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch {
      Alert.alert("Erro", "Não foi possível enviar a foto. Tente novamente.");
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleLogout = () => {
    Alert.alert("Sair", "Deseja realmente sair da sua conta?", [
      { text: "Cancelar", style: "cancel" },
      {
        text: "Sair",
        style: "destructive",
        onPress: async () => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
          setLoggingOut(true);
          try {
            await logout();
            router.replace("/");
          } catch {
            Alert.alert("Erro", "Não foi possível sair.");
          } finally {
            setLoggingOut(false);
          }
        },
      },
    ]);
  };

  const initials = user?.name
    ? user.name
        .split(" ")
        .slice(0, 2)
        .map((n) => n[0])
        .join("")
        .toUpperCase()
    : "?";

  const roleLabel = user?.role === "teacher" ? "Professor" : "Responsavel";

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
        <Text style={[styles.title, { color: colors.foreground }]}>Perfil</Text>
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingBottom: insets.bottom + (Platform.OS === "web" ? 34 : 0) + 100 },
        ]}
      >
        <View style={styles.avatarSection}>
          <TouchableOpacity
            style={styles.avatarWrap}
            onPress={handlePickPhoto}
            disabled={uploadingPhoto}
            activeOpacity={0.85}
          >
            {photoUrl ? (
              <ExpoImage
                source={{ uri: photoUrl }}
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
            <View style={[styles.cameraBadge, { backgroundColor: colors.primary, borderColor: colors.background }]}>
              {uploadingPhoto ? (
                <ActivityIndicator color="#fff" size="small" />
              ) : (
                <Feather name="camera" size={14} color="#fff" />
              )}
            </View>
          </TouchableOpacity>
          <Text style={[styles.name, { color: colors.foreground }]}>
            {user?.name ?? "Carregando..."}
          </Text>
          <View style={[styles.roleBadge, { backgroundColor: colors.secondary }]}>
            <Text style={[styles.roleText, { color: colors.primary }]}>
              {roleLabel}
            </Text>
          </View>
          <Text style={[styles.email, { color: colors.mutedForeground }]}>
            {user?.email}
          </Text>
        </View>

        {isParent && (
          <View
            style={[
              styles.ratingCard,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
          >
            <View style={styles.ratingCardHeader}>
              <Feather name="star" size={16} color={colors.primary} />
              <Text style={[styles.ratingCardTitle, { color: colors.foreground }]}>
                Sua avaliação como aluno
              </Text>
            </View>
            {studentReviewCount > 0 ? (
              <View style={styles.ratingCardRow}>
                <RatingPill
                  rating={studentRatingAvg}
                  reviewCount={studentReviewCount}
                  size={15}
                />
                <Text style={[styles.ratingCardMeta, { color: colors.mutedForeground }]}>
                  com base em {studentReviewCount}{" "}
                  {studentReviewCount === 1 ? "avaliação" : "avaliações"} de professores
                </Text>
              </View>
            ) : (
              <Text style={[styles.ratingCardEmpty, { color: colors.mutedForeground }]}>
                Você ainda não tem avaliações. Depois de uma aula concluída, o professor
                pode avaliar você.
              </Text>
            )}
          </View>
        )}

        {user?.role === "teacher" && (
          <TouchableOpacity
            style={[styles.menuItem, { backgroundColor: colors.card, borderColor: colors.border }]}
            onPress={() => router.push("/teacher/setup")}
            activeOpacity={0.85}
          >
            <View style={[styles.menuIcon, { backgroundColor: colors.secondary }]}>
              <Feather name="edit-3" size={18} color={colors.primary} />
            </View>
            <Text style={[styles.menuLabel, { color: colors.foreground }]}>
              Editar perfil de professor
            </Text>
            <Feather name="chevron-right" size={18} color={colors.mutedForeground} />
          </TouchableOpacity>
        )}

        {user?.role === "teacher" && <PaymentsOnboardingCard />}

        <View
          style={[styles.infoCard, { backgroundColor: colors.card, borderColor: colors.border }]}
        >
          <InfoRow
            colors={colors}
            icon="user"
            label="Nome"
            value={user?.name ?? "-"}
          />
          <View style={[styles.divider, { backgroundColor: colors.border }]} />
          <InfoRow
            colors={colors}
            icon="mail"
            label="Email"
            value={user?.email ?? "-"}
          />
          <View style={[styles.divider, { backgroundColor: colors.border }]} />
          <InfoRow
            colors={colors}
            icon="tag"
            label="Tipo de conta"
            value={roleLabel}
          />
        </View>

        <TouchableOpacity
          style={[styles.logoutBtn, { borderColor: colors.destructive }]}
          onPress={handleLogout}
          disabled={loggingOut}
          activeOpacity={0.8}
        >
          <Feather name="log-out" size={18} color={colors.destructive} />
          <Text style={[styles.logoutText, { color: colors.destructive }]}>
            {loggingOut ? "Saindo..." : "Sair da conta"}
          </Text>
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

function InfoRow({
  colors,
  icon,
  label,
  value,
}: {
  colors: any;
  icon: string;
  label: string;
  value: string;
}) {
  return (
    <View style={styles.infoRow}>
      <Feather name={icon as any} size={16} color={colors.mutedForeground} />
      <View style={{ flex: 1 }}>
        <Text style={[styles.infoLabel, { color: colors.mutedForeground }]}>
          {label}
        </Text>
        <Text style={[styles.infoValue, { color: colors.foreground }]}>
          {value}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    paddingHorizontal: 20,
    paddingBottom: 16,
    borderBottomWidth: 1,
  },
  title: {
    fontSize: 24,
    fontWeight: "700",
    fontFamily: "Inter_700Bold",
    letterSpacing: -0.5,
  },
  content: {
    padding: 24,
    gap: 16,
  },
  avatarSection: {
    alignItems: "center",
    gap: 8,
    marginBottom: 8,
  },
  avatarWrap: {
    position: "relative",
  },
  avatar: {
    width: 80,
    height: 80,
    borderRadius: 40,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  avatarText: {
    fontSize: 28,
    fontWeight: "700",
    fontFamily: "Inter_700Bold",
  },
  cameraBadge: {
    position: "absolute",
    right: 0,
    bottom: 4,
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
  },
  name: {
    fontSize: 20,
    fontWeight: "700",
    fontFamily: "Inter_700Bold",
  },
  roleBadge: {
    paddingHorizontal: 14,
    paddingVertical: 4,
    borderRadius: 100,
  },
  roleText: {
    fontSize: 13,
    fontWeight: "600",
    fontFamily: "Inter_600SemiBold",
  },
  email: {
    fontSize: 13,
    fontFamily: "Inter_400Regular",
  },
  ratingCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    gap: 10,
  },
  ratingCardHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  ratingCardTitle: {
    fontSize: 15,
    fontWeight: "700",
    fontFamily: "Inter_700Bold",
  },
  ratingCardRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    flexWrap: "wrap",
  },
  ratingCardMeta: {
    fontSize: 13,
    fontFamily: "Inter_400Regular",
    flex: 1,
  },
  ratingCardEmpty: {
    fontSize: 13,
    fontFamily: "Inter_400Regular",
    lineHeight: 19,
  },
  menuItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 16,
    borderRadius: 14,
    borderWidth: 1,
  },
  menuIcon: {
    width: 38,
    height: 38,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  menuLabel: {
    flex: 1,
    fontSize: 15,
    fontWeight: "500",
    fontFamily: "Inter_500Medium",
  },
  infoCard: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: "hidden",
  },
  infoRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 16,
  },
  divider: { height: 1 },
  infoLabel: {
    fontSize: 11,
    fontFamily: "Inter_400Regular",
    marginBottom: 2,
  },
  infoValue: {
    fontSize: 15,
    fontFamily: "Inter_500Medium",
  },
  logoutBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    padding: 16,
    borderRadius: 14,
    borderWidth: 2,
    marginTop: 8,
  },
  logoutText: {
    fontSize: 15,
    fontWeight: "600",
    fontFamily: "Inter_600SemiBold",
  },
});

import { Feather } from "@expo/vector-icons";
import * as Google from "expo-auth-session/providers/google";
import * as Haptics from "expo-haptics";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import * as WebBrowser from "expo-web-browser";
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
import { UserRole } from "@/types";

WebBrowser.maybeCompleteAuthSession();

export default function RegisterScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const {
    register,
    loginWithGoogle,
    isConfigured,
    googleClientId,
    googleIosClientId,
    googleAndroidClientId,
  } = useAuth();

  const [step, setStep] = useState<"role" | "form">("role");
  const [role, setRole] = useState<UserRole>("parent");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  const [request, response, promptAsync] = Google.useAuthRequest({
    webClientId: googleClientId ?? "not-configured",
    iosClientId: googleIosClientId ?? googleClientId ?? "not-configured",
    androidClientId: googleAndroidClientId ?? googleClientId ?? "not-configured",
  });

  useEffect(() => {
    if (response?.type === "success") {
      const idToken = response.authentication?.idToken;
      if (idToken) {
        setGoogleLoading(true);
        loginWithGoogle(idToken)
          .then(() => router.replace("/(main)"))
          .catch(() => Alert.alert("Erro", "Não foi possível entrar com Google."))
          .finally(() => setGoogleLoading(false));
      }
    }
  }, [response]);

  const handleRegister = async () => {
    if (!name.trim() || !email.trim() || !password.trim()) {
      Alert.alert("Atenção", "Preencha todos os campos.");
      return;
    }
    if (password.length < 6) {
      Alert.alert("Atenção", "A senha deve ter pelo menos 6 caracteres.");
      return;
    }
    if (!isConfigured) {
      Alert.alert("Firebase não configurado", "Adicione as variáveis de ambiente do Firebase.");
      return;
    }
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setLoading(true);
    try {
      await register(name.trim(), email.trim().toLowerCase(), password, role);
      router.replace("/(main)");
    } catch (e: any) {
      const msg =
        e.code === "auth/email-already-in-use"
          ? "Este email já está em uso."
          : "Erro ao cadastrar. Tente novamente.";
      Alert.alert("Erro", msg);
    } finally {
      setLoading(false);
    }
  };

  const handleGoogle = () => {
    const platformClientId =
      Platform.OS === "ios"
        ? googleIosClientId
        : Platform.OS === "android"
          ? googleAndroidClientId
          : googleClientId;
    const platformEnvVar =
      Platform.OS === "ios"
        ? "EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID"
        : Platform.OS === "android"
          ? "EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID"
          : "EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID";
    if (!platformClientId) {
      Alert.alert(
        "Google Sign-In não configurado",
        `Adicione a variável ${platformEnvVar} para ativar login com Google nesta plataforma.`
      );
      return;
    }
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    promptAsync();
  };

  return (
    <LinearGradient colors={["#1D4ED8", "#2563EB", "#3B82F6"]} style={{ flex: 1 }}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        style={{ flex: 1 }}
      >
        <ScrollView
          contentContainerStyle={[
            styles.container,
            { paddingTop: insets.top + 40, paddingBottom: insets.bottom + 24 },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          <TouchableOpacity
            style={styles.backBtn}
            onPress={() => (step === "form" ? setStep("role") : router.back())}
          >
            <Feather name="arrow-left" size={22} color="#FFFFFF" />
          </TouchableOpacity>

          <View style={styles.header}>
            <Text style={styles.appName}>Criar conta</Text>
            <Text style={styles.tagline}>
              {step === "role"
                ? "Qual é o seu perfil?"
                : role === "parent"
                ? "Dados do responsável"
                : "Dados do professor"}
            </Text>
          </View>

          {step === "role" ? (
            <View style={styles.roleContainer}>
              <RoleCard
                colors={colors}
                icon="users"
                title="Responsável"
                subtitle="Quero encontrar professores para meu filho"
                selected={role === "parent"}
                onPress={() => setRole("parent")}
              />
              <RoleCard
                colors={colors}
                icon="book"
                title="Professor"
                subtitle="Quero oferecer aulas particulares"
                selected={role === "teacher"}
                onPress={() => setRole("teacher")}
              />

              <TouchableOpacity
                style={[styles.googleBtn, { backgroundColor: "rgba(255,255,255,0.15)", borderColor: "rgba(255,255,255,0.3)" }]}
                onPress={handleGoogle}
                disabled={googleLoading}
                activeOpacity={0.85}
              >
                {googleLoading ? (
                  <ActivityIndicator color="#fff" size="small" />
                ) : (
                  <>
                    <View style={styles.googleIconWrap}>
                      <Text style={styles.googleIconG}>G</Text>
                    </View>
                    <Text style={styles.googleTextWhite}>Cadastrar com Google</Text>
                  </>
                )}
              </TouchableOpacity>

              <View style={styles.dividerRow}>
                <View style={[styles.dividerLine, { backgroundColor: "rgba(255,255,255,0.3)" }]} />
                <Text style={styles.dividerText}>ou preencha os dados</Text>
                <View style={[styles.dividerLine, { backgroundColor: "rgba(255,255,255,0.3)" }]} />
              </View>

              <TouchableOpacity
                style={[styles.btn, { backgroundColor: colors.accent }]}
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  setStep("form");
                }}
                activeOpacity={0.85}
              >
                <Text style={styles.btnText}>Continuar com email</Text>
                <Feather name="arrow-right" size={18} color="#FFFFFF" />
              </TouchableOpacity>
            </View>
          ) : (
            <View style={[styles.card, { backgroundColor: colors.card }]}>
              <View style={[styles.inputWrap, { borderColor: colors.border, backgroundColor: colors.muted }]}>
                <Feather name="user" size={18} color={colors.mutedForeground} />
                <TextInput
                  style={[styles.input, { color: colors.foreground }]}
                  placeholder="Nome completo"
                  placeholderTextColor={colors.mutedForeground}
                  value={name}
                  onChangeText={setName}
                  autoCapitalize="words"
                />
              </View>
              <View style={[styles.inputWrap, { borderColor: colors.border, backgroundColor: colors.muted }]}>
                <Feather name="mail" size={18} color={colors.mutedForeground} />
                <TextInput
                  style={[styles.input, { color: colors.foreground }]}
                  placeholder="Email"
                  placeholderTextColor={colors.mutedForeground}
                  value={email}
                  onChangeText={setEmail}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>
              <View style={[styles.inputWrap, { borderColor: colors.border, backgroundColor: colors.muted }]}>
                <Feather name="lock" size={18} color={colors.mutedForeground} />
                <TextInput
                  style={[styles.input, { color: colors.foreground }]}
                  placeholder="Senha (mín. 6 caracteres)"
                  placeholderTextColor={colors.mutedForeground}
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry={!showPassword}
                />
                <TouchableOpacity onPress={() => setShowPassword(!showPassword)}>
                  <Feather name={showPassword ? "eye-off" : "eye"} size={18} color={colors.mutedForeground} />
                </TouchableOpacity>
              </View>
              <TouchableOpacity
                style={[styles.btn, { backgroundColor: colors.primary }]}
                onPress={handleRegister}
                disabled={loading}
                activeOpacity={0.85}
              >
                {loading ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <>
                    <Text style={styles.btnText}>Criar conta</Text>
                    <Feather name="check" size={18} color="#FFFFFF" />
                  </>
                )}
              </TouchableOpacity>
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </LinearGradient>
  );
}

function RoleCard({ colors, icon, title, subtitle, selected, onPress }: any) {
  return (
    <TouchableOpacity
      style={[
        styles.roleCard,
        {
          backgroundColor: selected ? colors.primary : colors.card,
          borderColor: selected ? colors.primary : colors.border,
        },
      ]}
      onPress={onPress}
      activeOpacity={0.8}
    >
      <View style={[styles.roleIcon, { backgroundColor: selected ? "rgba(255,255,255,0.2)" : colors.secondary }]}>
        <Feather name={icon} size={24} color={selected ? "#FFFFFF" : colors.primary} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[styles.roleTitle, { color: selected ? "#FFFFFF" : colors.foreground }]}>{title}</Text>
        <Text style={[styles.roleSubtitle, { color: selected ? "rgba(255,255,255,0.8)" : colors.mutedForeground }]}>
          {subtitle}
        </Text>
      </View>
      {selected && <Feather name="check-circle" size={20} color="#FFFFFF" />}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  container: { flexGrow: 1, paddingHorizontal: 24, gap: 20 },
  backBtn: { width: 40, height: 40, justifyContent: "center" },
  header: { gap: 6 },
  appName: { fontSize: 28, fontWeight: "800", color: "#FFFFFF", fontFamily: "Inter_700Bold", letterSpacing: -0.5 },
  tagline: { fontSize: 15, color: "rgba(255,255,255,0.8)", fontFamily: "Inter_400Regular" },
  roleContainer: { gap: 12 },
  roleCard: { borderRadius: 16, padding: 18, flexDirection: "row", alignItems: "center", gap: 14, borderWidth: 2 },
  roleIcon: { width: 48, height: 48, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  roleTitle: { fontSize: 16, fontWeight: "700", fontFamily: "Inter_700Bold" },
  roleSubtitle: { fontSize: 13, fontFamily: "Inter_400Regular", marginTop: 2 },
  googleBtn: {
    flexDirection: "row", alignItems: "center", justifyContent: "center",
    gap: 10, borderWidth: 1.5, borderRadius: 14, paddingVertical: 14,
  },
  googleIconWrap: {
    width: 22, height: 22, borderRadius: 11,
    backgroundColor: "#fff", alignItems: "center", justifyContent: "center",
  },
  googleIconG: { fontSize: 13, fontWeight: "700", color: "#4285F4" },
  googleTextWhite: { fontSize: 15, fontWeight: "600", fontFamily: "Inter_600SemiBold", color: "#FFFFFF" },
  dividerRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  dividerLine: { flex: 1, height: 1 },
  dividerText: { fontSize: 12, fontFamily: "Inter_400Regular", color: "rgba(255,255,255,0.7)" },
  card: { borderRadius: 20, padding: 24, gap: 14, shadowColor: "#000", shadowOpacity: 0.12, shadowRadius: 20, shadowOffset: { width: 0, height: 8 }, elevation: 6 },
  inputWrap: { flexDirection: "row", alignItems: "center", borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 14, gap: 10 },
  input: { flex: 1, fontSize: 15, fontFamily: "Inter_400Regular" },
  btn: { borderRadius: 12, paddingVertical: 16, alignItems: "center", flexDirection: "row", justifyContent: "center", gap: 8 },
  btnText: { color: "#FFFFFF", fontSize: 16, fontWeight: "700", fontFamily: "Inter_600SemiBold" },
});

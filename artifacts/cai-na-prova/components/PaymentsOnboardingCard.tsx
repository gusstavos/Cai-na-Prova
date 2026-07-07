import { Feather } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useFocusEffect } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import React, { useCallback, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";

import {
  useConnectMercadoPago,
  useGetConnectStatus,
  type ConnectStatus,
} from "@workspace/api-client-react";
import { useColors } from "@/hooks/useColors";

const CONNECT_RETURN_URL = "cai-na-prova://connect-return";

type ViewModel = {
  icon: keyof typeof Feather.glyphMap;
  tone: "success" | "warning" | "neutral";
  title: string;
  description: string;
  action?: string;
};

function buildViewModel(status: ConnectStatus): ViewModel {
  if (status.connected || status.onboardingStatus === "connected") {
    return {
      icon: "check-circle",
      tone: "success",
      title: "Pagamentos ativos",
      description:
        "Sua conta do Mercado Pago está conectada e pronta para receber os pagamentos das suas aulas.",
    };
  }
  return {
    icon: "credit-card",
    tone: "neutral",
    title: "Conectar conta Mercado Pago",
    description:
      "Para receber pelas aulas, conecte sua conta do Mercado Pago. É rápido e seguro.",
    action: "Conectar Mercado Pago",
  };
}

export function PaymentsOnboardingCard() {
  const colors = useColors();
  const [opening, setOpening] = useState(false);

  const statusQuery = useGetConnectStatus();
  const connectMP = useConnectMercadoPago();

  // Re-check status whenever the profile screen regains focus (e.g. after the
  // user finishes onboarding in the browser and returns to the app).
  useFocusEffect(
    useCallback(() => {
      statusQuery.refetch();
    }, [statusQuery]),
  );

  const handleOnboard = useCallback(async () => {
    if (opening) return;
    setOpening(true);
    try {
      if (Platform.OS !== "web") {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      }
      const { url } = await connectMP.mutateAsync();
      if (Platform.OS === "web") {
        await WebBrowser.openBrowserAsync(url);
      } else {
        await WebBrowser.openAuthSessionAsync(url, CONNECT_RETURN_URL);
      }
      await statusQuery.refetch();
    } catch {
      Alert.alert(
        "Erro",
        "Não foi possível abrir a conexão com o Mercado Pago. Tente novamente.",
      );
    } finally {
      setOpening(false);
    }
  }, [opening, connectMP, statusQuery]);

  if (statusQuery.isLoading) {
    return (
      <View
        style={[
          styles.card,
          { backgroundColor: colors.card, borderColor: colors.border },
        ]}
      >
        <ActivityIndicator color={colors.primary} />
        <Text style={[styles.loadingText, { color: colors.mutedForeground }]}>
          Carregando pagamentos...
        </Text>
      </View>
    );
  }

  if (statusQuery.isError || !statusQuery.data) {
    return (
      <View
        style={[
          styles.card,
          { backgroundColor: colors.card, borderColor: colors.border },
        ]}
      >
        <View style={styles.headerRow}>
          <View
            style={[styles.iconWrap, { backgroundColor: colors.secondary }]}
          >
            <Feather name="wifi-off" size={18} color={colors.destructive} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.title, { color: colors.foreground }]}>
              Pagamentos
            </Text>
            <Text
              style={[styles.description, { color: colors.mutedForeground }]}
            >
              Não foi possível carregar o status de pagamentos.
            </Text>
          </View>
        </View>
        <TouchableOpacity
          style={[styles.secondaryBtn, { borderColor: colors.border }]}
          onPress={() => statusQuery.refetch()}
          activeOpacity={0.8}
        >
          <Feather name="refresh-cw" size={15} color={colors.foreground} />
          <Text style={[styles.secondaryText, { color: colors.foreground }]}>
            Tentar novamente
          </Text>
        </TouchableOpacity>
      </View>
    );
  }

  const vm = buildViewModel(statusQuery.data);
  const accent =
    vm.tone === "success"
      ? colors.success
      : vm.tone === "warning"
        ? "#F59E0B"
        : colors.primary;

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.card, borderColor: colors.border },
      ]}
    >
      <View style={styles.headerRow}>
        <View style={[styles.iconWrap, { backgroundColor: `${accent}22` }]}>
          <Feather name={vm.icon} size={18} color={accent} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: colors.foreground }]}>
            {vm.title}
          </Text>
          <Text style={[styles.description, { color: colors.mutedForeground }]}>
            {vm.description}
          </Text>
        </View>
      </View>

      {vm.action ? (
        <TouchableOpacity
          style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
          onPress={handleOnboard}
          disabled={opening}
          activeOpacity={0.85}
        >
          {opening ? (
            <ActivityIndicator color="#FFFFFF" size="small" />
          ) : (
            <>
              <Feather name="external-link" size={16} color="#FFFFFF" />
              <Text style={styles.primaryText}>{vm.action}</Text>
            </>
          )}
        </TouchableOpacity>
      ) : (
        <TouchableOpacity
          style={[styles.secondaryBtn, { borderColor: colors.border }]}
          onPress={() => statusQuery.refetch()}
          disabled={statusQuery.isFetching}
          activeOpacity={0.8}
        >
          <Feather name="refresh-cw" size={15} color={colors.foreground} />
          <Text style={[styles.secondaryText, { color: colors.foreground }]}>
            {statusQuery.isFetching ? "Atualizando..." : "Atualizar status"}
          </Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    gap: 14,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  iconWrap: {
    width: 38,
    height: 38,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  title: {
    fontSize: 15,
    fontWeight: "600",
    fontFamily: "Inter_600SemiBold",
    marginBottom: 2,
  },
  description: {
    fontSize: 13,
    lineHeight: 18,
    fontFamily: "Inter_400Regular",
  },
  loadingText: {
    fontSize: 13,
    fontFamily: "Inter_400Regular",
    textAlign: "center",
  },
  primaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 13,
    borderRadius: 12,
  },
  primaryText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "600",
    fontFamily: "Inter_600SemiBold",
  },
  secondaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: 1,
  },
  secondaryText: {
    fontSize: 13,
    fontWeight: "500",
    fontFamily: "Inter_500Medium",
  },
});

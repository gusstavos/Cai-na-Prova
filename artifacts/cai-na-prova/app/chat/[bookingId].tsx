import { Feather } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import * as Linking from "expo-linking";
import { router, useLocalSearchParams } from "expo-router";
import {
  addDoc,
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
} from "firebase/firestore";
import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  FlatList,
  KeyboardAvoidingView,
  Platform,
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
import { Booking, ChatMessage } from "@/types";

export default function ChatScreen() {
  const { bookingId } = useLocalSearchParams<{ bookingId: string }>();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();

  const [booking, setBooking] = useState<Booking | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [toastMsg, setToastMsg] = useState("");
  const toastOpacity = useRef(new Animated.Value(0)).current;

  const flatRef = useRef<FlatList>(null);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    Animated.sequence([
      Animated.timing(toastOpacity, { toValue: 1, duration: 200, useNativeDriver: true }),
      Animated.delay(1600),
      Animated.timing(toastOpacity, { toValue: 0, duration: 300, useNativeDriver: true }),
    ]).start();
  };

  const copyText = async (value: string, label = "Copiado!") => {
    await Clipboard.setStringAsync(value);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    showToast(label);
  };

  useEffect(() => {
    if (!bookingId) return;
    const unsub = onSnapshot(doc(db, "bookings", bookingId), (snap) => {
      if (snap.exists()) setBooking({ id: snap.id, ...snap.data() } as Booking);
    });
    return unsub;
  }, [bookingId]);

  useEffect(() => {
    if (!bookingId) return;
    const q = query(
      collection(db, "chats", bookingId, "messages"),
      orderBy("createdAt", "asc")
    );
    const unsub = onSnapshot(q, (snap) => {
      const msgs = snap.docs.map((d) => ({
        id: d.id,
        ...d.data(),
        createdAt: d.data().createdAt?.toMillis?.() ?? Date.now(),
      })) as ChatMessage[];
      setMessages(msgs);
      setLoading(false);
      setTimeout(() => flatRef.current?.scrollToEnd({ animated: true }), 100);
    });
    return unsub;
  }, [bookingId]);

  const handleSend = async () => {
    if (!text.trim() || !user || !bookingId) return;
    const msgText = text.trim();
    setText("");
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setSending(true);
    try {
      await addDoc(collection(db, "chats", bookingId, "messages"), {
        senderId: user.uid,
        senderName: user.name,
        text: msgText,
        createdAt: serverTimestamp(),
      });
    } catch {
      setText(msgText);
    } finally {
      setSending(false);
    }
  };

  const otherName =
    user?.role === "parent" ? booking?.teacherName : booking?.parentName;
  const subject = booking?.subject ?? "Aula";

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: colors.background }]}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      {/* Header */}
      <View
        style={[
          styles.header,
          {
            paddingTop: insets.top + (Platform.OS === "web" ? 67 : 0) + 12,
            backgroundColor: colors.card,
            borderBottomColor: colors.border,
          },
        ]}
      >
        <TouchableOpacity style={styles.backBtn} onPress={() => router.back()}>
          <Feather name="arrow-left" size={22} color={colors.foreground} />
        </TouchableOpacity>
        <View style={styles.headerInfo}>
          <View style={[styles.headerAvatar, { backgroundColor: colors.secondary }]}>
            <Text style={[styles.headerAvatarText, { color: colors.primary }]}>
              {otherName
                ? otherName.split(" ").slice(0, 2).map((n: string) => n[0]).join("").toUpperCase()
                : "?"}
            </Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.headerName, { color: colors.foreground }]}>
              {otherName ?? "Carregando..."}
            </Text>
            <Text style={[styles.headerSubject, { color: colors.mutedForeground }]} numberOfLines={1}>
              {subject}
              {booking?.date
                ? ` • ${new Date(booking.date + "T00:00").toLocaleDateString("pt-BR", { day: "numeric", month: "short" })}`
                : ""}
              {booking?.time ? ` às ${booking.time}` : ""}
            </Text>
          </View>
        </View>

        {/* Entrar na aula button in header if confirmed */}
        {booking?.status === "confirmed" && booking.meetLink && (
          <TouchableOpacity
            style={[styles.headerMeetBtn, { backgroundColor: "#10B981" }]}
            onPress={() => Linking.openURL(booking.meetLink!)}
            activeOpacity={0.85}
          >
            <Feather name="video" size={14} color="#fff" />
            <Text style={styles.headerMeetBtnText}>Entrar</Text>
          </TouchableOpacity>
        )}
      </View>

      {/* Messages */}
      {loading ? (
        <View style={styles.centered}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : (
        <FlatList
          ref={flatRef}
          data={messages}
          keyExtractor={(m) => m.id}
          contentContainerStyle={[styles.messageList, { paddingBottom: 16 }]}
          showsVerticalScrollIndicator={false}
          onContentSizeChange={() => flatRef.current?.scrollToEnd({ animated: false })}
          ListEmptyComponent={
            <View style={styles.emptyChat}>
              <View style={[styles.emptyChatIcon, { backgroundColor: colors.secondary }]}>
                <Feather name="message-circle" size={28} color={colors.primary} />
              </View>
              <Text style={[styles.emptyChatTitle, { color: colors.foreground }]}>
                Nenhuma mensagem ainda
              </Text>
              <Text style={[styles.emptyChatText, { color: colors.mutedForeground }]}>
                Envie uma mensagem para combinar os detalhes da aula
              </Text>
            </View>
          }
          renderItem={({ item, index }) => {
            if (item.isSystem) {
              return (
                <SystemMessage
                  message={item}
                  colors={colors}
                  onCopy={copyText}
                  onOpenLink={Linking.openURL}
                />
              );
            }
            const isOwn = item.senderId === user?.uid;
            const prev = messages[index - 1];
            const showSender = !isOwn && (!prev || prev.senderId !== item.senderId || !!prev.isSystem);
            const showTime =
              index === messages.length - 1 ||
              messages[index + 1]?.senderId !== item.senderId ||
              !!messages[index + 1]?.isSystem;

            return (
              <MessageBubble
                message={item}
                isOwn={isOwn}
                showSender={showSender}
                showTime={showTime}
                colors={colors}
                onCopy={copyText}
              />
            );
          }}
        />
      )}

      {/* Toast */}
      <Animated.View
        style={[styles.toast, { opacity: toastOpacity }]}
        pointerEvents="none"
      >
        <Feather name="check-circle" size={14} color="#fff" />
        <Text style={styles.toastText}>{toastMsg}</Text>
      </Animated.View>

      {/* Input bar */}
      <View
        style={[
          styles.inputBar,
          {
            paddingBottom: insets.bottom + (Platform.OS === "web" ? 12 : 8),
            backgroundColor: colors.card,
            borderTopColor: colors.border,
          },
        ]}
      >
        <TextInput
          style={[
            styles.input,
            {
              backgroundColor: colors.muted,
              borderColor: colors.border,
              color: colors.foreground,
            },
          ]}
          placeholder="Escreva uma mensagem..."
          placeholderTextColor={colors.mutedForeground}
          value={text}
          onChangeText={setText}
          multiline
          maxLength={500}
          onSubmitEditing={handleSend}
          blurOnSubmit={false}
        />
        <TouchableOpacity
          style={[
            styles.sendBtn,
            { backgroundColor: text.trim() ? colors.primary : colors.muted },
          ]}
          onPress={handleSend}
          disabled={!text.trim() || sending}
          activeOpacity={0.85}
        >
          {sending ? (
            <ActivityIndicator color="#fff" size="small" />
          ) : (
            <Feather
              name="send"
              size={18}
              color={text.trim() ? "#FFFFFF" : colors.mutedForeground}
            />
          )}
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  );
}

function SystemMessage({
  message,
  colors,
  onCopy,
  onOpenLink,
}: {
  message: ChatMessage;
  colors: any;
  onCopy: (text: string, label?: string) => void;
  onOpenLink: (url: string) => void;
}) {
  const hasMeet = !!message.meetLink;

  return (
    <View style={styles.systemRow}>
      <View
        style={[
          styles.systemCard,
          { backgroundColor: hasMeet ? "#EFF6FF" : colors.muted, borderColor: hasMeet ? "#BFDBFE" : colors.border },
        ]}
      >
        {hasMeet && (
          <View style={styles.systemMeetHeader}>
            <View style={[styles.meetIconWrap, { backgroundColor: "#2563EB" }]}>
              <Feather name="video" size={14} color="#fff" />
            </View>
            <Text style={[styles.systemTitle, { color: "#1E40AF" }]}>
              Aula confirmada! 🎉
            </Text>
          </View>
        )}
        <Text style={[styles.systemText, { color: hasMeet ? "#1E3A8A" : colors.foreground }]}>
          {message.text}
        </Text>
        {hasMeet && (
          <View style={[styles.meetLinkBox, { backgroundColor: "#DBEAFE" }]}>
            <Text style={styles.meetLinkText} numberOfLines={1}>
              {message.meetLink}
            </Text>
          </View>
        )}
        <View style={styles.systemActions}>
          {hasMeet && (
            <TouchableOpacity
              style={[styles.systemBtn, { backgroundColor: "#2563EB" }]}
              onPress={() => onOpenLink(message.meetLink!)}
              activeOpacity={0.85}
            >
              <Feather name="video" size={13} color="#fff" />
              <Text style={[styles.systemBtnText, { color: "#fff" }]}>Entrar na aula</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            style={[
              styles.systemBtn,
              { backgroundColor: hasMeet ? "#EFF6FF" : colors.muted, borderWidth: 1, borderColor: hasMeet ? "#BFDBFE" : colors.border },
            ]}
            onPress={() => onCopy(message.meetLink ?? message.text, hasMeet ? "Link copiado!" : "Copiado!")}
            activeOpacity={0.85}
          >
            <Feather name="copy" size={13} color={hasMeet ? "#2563EB" : colors.foreground} />
            <Text style={[styles.systemBtnText, { color: hasMeet ? "#2563EB" : colors.foreground }]}>
              {hasMeet ? "Copiar link" : "Copiar"}
            </Text>
          </TouchableOpacity>
        </View>
        <Text style={[styles.systemTime, { color: colors.mutedForeground }]}>
          {new Date(message.createdAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}
        </Text>
      </View>
    </View>
  );
}

function MessageBubble({
  message,
  isOwn,
  showSender,
  showTime,
  colors,
  onCopy,
}: {
  message: ChatMessage;
  isOwn: boolean;
  showSender: boolean;
  showTime: boolean;
  colors: any;
  onCopy: (text: string, label?: string) => void;
}) {
  const time = new Date(message.createdAt).toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
  });

  return (
    <View style={[styles.bubbleRow, isOwn ? styles.bubbleRowOwn : styles.bubbleRowOther]}>
      {!isOwn && (
        <View
          style={[
            styles.bubbleAvatar,
            { backgroundColor: colors.secondary, opacity: showSender ? 1 : 0 },
          ]}
        >
          <Text style={[styles.bubbleAvatarText, { color: colors.primary }]}>
            {message.senderName
              .split(" ")
              .slice(0, 2)
              .map((n: string) => n[0])
              .join("")
              .toUpperCase()}
          </Text>
        </View>
      )}
      <View style={[styles.bubbleContent, isOwn ? styles.bubbleContentOwn : styles.bubbleContentOther]}>
        {showSender && !isOwn && (
          <Text style={[styles.bubbleSender, { color: colors.primary }]}>
            {message.senderName}
          </Text>
        )}
        <TouchableOpacity
          activeOpacity={0.85}
          onLongPress={() => onCopy(message.text)}
          delayLongPress={400}
        >
          <View
            style={[
              styles.bubble,
              isOwn
                ? [styles.bubbleOwn, { backgroundColor: colors.primary }]
                : [styles.bubbleOther, { backgroundColor: colors.card, borderColor: colors.border }],
            ]}
          >
            <Text style={[styles.bubbleText, { color: isOwn ? "#FFFFFF" : colors.foreground }]}>
              {message.text}
            </Text>
            {/* Inline copy icon on hover/long hint */}
            <TouchableOpacity
              style={[
                styles.inlineCopyBtn,
                { backgroundColor: isOwn ? "rgba(255,255,255,0.2)" : "rgba(0,0,0,0.06)" },
              ]}
              onPress={() => onCopy(message.text)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Feather name="copy" size={11} color={isOwn ? "rgba(255,255,255,0.8)" : colors.mutedForeground} />
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
        {showTime && (
          <Text style={[styles.bubbleTime, { color: colors.mutedForeground }]}>{time}</Text>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingBottom: 14,
    borderBottomWidth: 1,
    gap: 10,
  },
  backBtn: { width: 36, height: 36, justifyContent: "center" },
  headerInfo: { flexDirection: "row", alignItems: "center", gap: 10, flex: 1 },
  headerAvatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
  },
  headerAvatarText: { fontSize: 14, fontWeight: "700", fontFamily: "Inter_700Bold" },
  headerName: { fontSize: 15, fontWeight: "600", fontFamily: "Inter_600SemiBold" },
  headerSubject: { fontSize: 12, fontFamily: "Inter_400Regular", marginTop: 1 },
  headerMeetBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
  },
  headerMeetBtnText: { fontSize: 12, fontWeight: "700", fontFamily: "Inter_700Bold", color: "#fff" },
  centered: { flex: 1, alignItems: "center", justifyContent: "center" },
  messageList: { paddingHorizontal: 16, paddingTop: 16, gap: 2 },
  emptyChat: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingTop: 80,
    gap: 12,
    paddingHorizontal: 40,
  },
  emptyChatIcon: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  emptyChatTitle: { fontSize: 17, fontWeight: "600", fontFamily: "Inter_600SemiBold", textAlign: "center" },
  emptyChatText: { fontSize: 13, fontFamily: "Inter_400Regular", textAlign: "center", lineHeight: 20 },
  // System message
  systemRow: { alignItems: "center", marginVertical: 10, paddingHorizontal: 8 },
  systemCard: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    gap: 10,
    width: "100%",
  },
  systemMeetHeader: { flexDirection: "row", alignItems: "center", gap: 8 },
  meetIconWrap: { width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  systemTitle: { fontSize: 15, fontWeight: "700", fontFamily: "Inter_700Bold" },
  systemText: { fontSize: 13, fontFamily: "Inter_400Regular", lineHeight: 20 },
  meetLinkBox: { borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 },
  meetLinkText: { fontSize: 12, fontFamily: "Inter_400Regular", color: "#1D4ED8" },
  systemActions: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  systemBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 10,
  },
  systemBtnText: { fontSize: 13, fontWeight: "600", fontFamily: "Inter_600SemiBold" },
  systemTime: { fontSize: 10, fontFamily: "Inter_400Regular", textAlign: "right" },
  // Bubbles
  bubbleRow: { flexDirection: "row", alignItems: "flex-end", marginVertical: 2, gap: 8 },
  bubbleRowOwn: { justifyContent: "flex-end" },
  bubbleRowOther: { justifyContent: "flex-start" },
  bubbleAvatar: { width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  bubbleAvatarText: { fontSize: 10, fontWeight: "700", fontFamily: "Inter_700Bold" },
  bubbleContent: { maxWidth: "75%", gap: 3 },
  bubbleContentOwn: { alignItems: "flex-end" },
  bubbleContentOther: { alignItems: "flex-start" },
  bubbleSender: { fontSize: 11, fontWeight: "600", fontFamily: "Inter_600SemiBold", marginLeft: 4 },
  bubble: { paddingHorizontal: 14, paddingVertical: 10, paddingBottom: 8, borderRadius: 18, position: "relative" },
  bubbleOwn: { borderBottomRightRadius: 4 },
  bubbleOther: { borderBottomLeftRadius: 4, borderWidth: 1 },
  bubbleText: { fontSize: 15, fontFamily: "Inter_400Regular", lineHeight: 21, paddingRight: 20 },
  bubbleTime: { fontSize: 10, fontFamily: "Inter_400Regular", marginHorizontal: 4 },
  inlineCopyBtn: {
    position: "absolute",
    bottom: 8,
    right: 8,
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  // Input
  inputBar: {
    flexDirection: "row",
    alignItems: "flex-end",
    paddingHorizontal: 16,
    paddingTop: 12,
    borderTopWidth: 1,
    gap: 10,
  },
  input: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 22,
    paddingHorizontal: 16,
    paddingVertical: 10,
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    maxHeight: 120,
    minHeight: 44,
  },
  sendBtn: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  // Toast
  toast: {
    position: "absolute",
    bottom: 100,
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "rgba(0,0,0,0.75)",
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 24,
    zIndex: 100,
  },
  toastText: { color: "#fff", fontSize: 13, fontWeight: "600", fontFamily: "Inter_600SemiBold" },
});

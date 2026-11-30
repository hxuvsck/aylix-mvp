import { Feather } from "@expo/vector-icons";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import * as Location from "expo-location";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { T } from "@/components/ui";
import { api, useApp } from "@/lib/app";
import type { Message } from "@/lib/types";
import { c, r, s } from "@/lib/theme";

// TR-10 / OP-05 Chat — the same screen for traveler and operator
function ask(message: string, onYes: () => void) {
  if (Platform.OS === "web") {
    if (window.confirm(message)) onYes();
    return;
  }
  Alert.alert("", message, [{ text: "Cancel", style: "cancel" }, { text: "OK", onPress: onYes }]);
}

function tell(message: string) {
  if (Platform.OS === "web") window.alert(message);
  else Alert.alert("", message);
}

// A photo in the chat. Signed links expire, so each one is fetched when shown.
function PhotoBubble({ path }: { path: string }) {
  const [uri, setUri] = useState<string | null>(null);
  useEffect(() => { api.photoUrl(path).then(setUri).catch(() => setUri(null)); }, [path]);
  if (!uri) return <View style={{ width: 200, height: 150, alignItems: "center", justifyContent: "center" }}><ActivityIndicator color={c.blue} /></View>;
  return (
    <Pressable accessibilityRole="imagebutton" onPress={() => Linking.openURL(uri)}>
      <Image source={{ uri }} style={{ width: 220, height: 165, borderRadius: r.md }} contentFit="cover" />
    </Pressable>
  );
}

function LocationBubble({ lat, lng, mine }: { lat: number; lng: number; mine: boolean }) {
  const { t } = useApp();
  const fg = mine ? c.onColor : c.text;
  return (
    <Pressable accessibilityRole="link" onPress={() => Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${lat},${lng}`)} style={{ gap: 4 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: s(2) }}>
        <Feather name="map-pin" size={18} color={fg} />
        <T color={fg} style={{ fontWeight: "600" }}>{t("chat.locationShared")}</T>
      </View>
      <T k="bodySm" color={mine ? "rgba(255,255,255,0.85)" : c.blue} style={{ textDecorationLine: "underline" }}>{t("chat.openMap")}</T>
    </Pressable>
  );
}

export default function Chat({ requestId, messages, meId, open, header, onSent, partner, canShareLocation }: {
  requestId: string; messages: Message[]; meId: string; open: boolean; header?: React.ReactNode; onSent: () => void;
  partner?: string; canShareLocation?: boolean;
}) {
  const { t } = useApp();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [tray, setTray] = useState(false);
  const [busy, setBusy] = useState(false);

  const sendPhoto = async (from: "camera" | "library") => {
    setTray(false);
    const perm = from === "camera" ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return tell(t(from === "camera" ? "chat.permCamera" : "chat.permPhotos"));
    const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], quality: 0.5, base64: true, exif: false };
    const res = from === "camera" ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
    const a = res.canceled ? null : res.assets[0];
    if (!a?.base64) return;
    setBusy(true);
    try {
      await api.sendPhoto(requestId, { base64: a.base64, mime: a.mimeType ?? "image/jpeg" });
      onSent();
    } catch {
      tell(t("chat.sendFailed"));
    } finally {
      setBusy(false);
    }
  };

  const shareLocation = () => {
    setTray(false);
    ask(t("chat.locationConfirm", { name: partner || t("chat.yourLocal") }), async () => {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (!perm.granted) return tell(t("chat.permLocation"));
      setBusy(true);
      try {
        const p = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
        await api.sendLocation(requestId, p.coords.latitude, p.coords.longitude);
        onSent();
      } catch {
        tell(t("chat.sendFailed"));
      } finally {
        setBusy(false);
      }
    });
  };
  const scroll = useRef<ScrollView>(null);

  useEffect(() => { setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50); }, [messages.length]);

  const send = async () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      await api.sendMessage(requestId, body);
      setText("");
      onSent();
    } finally {
      setSending(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={90}>
      {header}
      <ScrollView ref={scroll} contentContainerStyle={{ padding: s(4), gap: s(2) }}>
        <T k="bodySm" color={c.text3} style={{ textAlign: "center", marginBottom: s(2) }}>{t("chat.voice")} {t("chat.location")}</T>
        {messages.map((m) => {
          if (!m.sender_id) {
            return (
              <View key={m.id} style={{ alignSelf: "center", backgroundColor: c.neutralTint, borderRadius: r.pill, paddingHorizontal: s(3), paddingVertical: 4, maxWidth: "90%" }}>
                <T k="bodySm" color={c.text2} style={{ textAlign: "center" }}>{m.body}</T>
              </View>
            );
          }
          const mine = m.sender_id === meId;
          return (
            <View
              key={m.id}
              style={{
                alignSelf: mine ? "flex-end" : "flex-start", maxWidth: "82%", paddingHorizontal: s(4), paddingVertical: s(3),
                borderRadius: r.lg, backgroundColor: mine ? c.blue : c.surface, borderWidth: mine ? 0 : 1, borderColor: c.hairline,
                borderBottomRightRadius: mine ? 4 : r.lg, borderBottomLeftRadius: mine ? r.lg : 4,
              }}
            >
              {m.kind === "image" && m.image_path ? (
                <PhotoBubble path={m.image_path} />
              ) : m.kind === "location" && m.lat != null && m.lng != null ? (
                <LocationBubble lat={m.lat} lng={m.lng} mine={mine} />
              ) : (
                <T color={mine ? c.onColor : c.text}>{m.body}</T>
              )}
              <T k="bodySm" color={mine ? "rgba(255,255,255,0.75)" : c.text3} style={{ fontSize: 11, alignSelf: "flex-end" }}>
                {new Date(m.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
              </T>
            </View>
          );
        })}
      </ScrollView>
      <SafeAreaView edges={["bottom"]} style={{ backgroundColor: c.surface, borderTopWidth: 1, borderColor: c.hairline }}>
        {open && tray && (
          <View style={{ flexDirection: "row", gap: s(2), paddingHorizontal: s(3), paddingTop: s(3) }}>
            {Platform.OS !== "web" && <TrayButton icon="camera" label={t("chat.camera")} onPress={() => sendPhoto("camera")} />}
            <TrayButton icon="image" label={t("chat.photos")} onPress={() => sendPhoto("library")} />
            {canShareLocation && <TrayButton icon="map-pin" label={t("chat.shareLocation")} onPress={shareLocation} />}
          </View>
        )}
        {open ? (
          <View style={{ flexDirection: "row", alignItems: "flex-end", gap: s(2), padding: s(3) }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("chat.attach")}
              accessibilityState={{ expanded: tray }}
              onPress={() => setTray((v) => !v)}
              disabled={busy}
              style={{ width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: c.border, alignItems: "center", justifyContent: "center" }}
            >
              {busy ? <ActivityIndicator color={c.blue} /> : <Feather name={tray ? "x" : "plus"} size={22} color={c.navy} />}
            </Pressable>
            <TextInput
              value={text}
              onChangeText={setText}
              placeholder={t("chat.placeholder")}
              placeholderTextColor={c.text3}
              multiline
              accessibilityLabel={t("chat.placeholder")}
              onSubmitEditing={send}
              style={{ flex: 1, minHeight: 44, maxHeight: 120, borderWidth: 1, borderColor: c.border, borderRadius: 22, paddingHorizontal: s(4), paddingTop: 11, fontSize: 16, color: c.text, backgroundColor: c.surface }}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("chat.send")}
              onPress={send}
              style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: text.trim() ? c.blue : c.disabled, alignItems: "center", justifyContent: "center" }}
            >
              <Feather name="send" size={20} color={text.trim() ? c.onColor : c.text3} />
            </Pressable>
          </View>
        ) : (
          <T k="bodySm" color={c.text2} style={{ textAlign: "center", padding: s(4) }}>{t("chat.readonly")}</T>
        )}
      </SafeAreaView>
    </KeyboardAvoidingView>
  );
}

function TrayButton({ icon, label, onPress }: { icon: "camera" | "image" | "map-pin"; label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={{ flex: 1, minHeight: 64, borderRadius: r.md, backgroundColor: c.blueTint, alignItems: "center", justifyContent: "center", gap: 4, padding: s(2) }}
    >
      <Feather name={icon} size={22} color={c.blue} />
      <T k="bodySm" color={c.blue} style={{ fontWeight: "600", textAlign: "center" }}>{label}</T>
    </Pressable>
  );
}

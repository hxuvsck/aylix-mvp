import { Feather } from "@expo/vector-icons";
import { router } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Alert, Platform, Pressable, View } from "react-native";
import { T } from "@/components/ui";
import { api, useApp } from "@/lib/app";
import { getFix } from "@/lib/location";
import { c, r, s } from "@/lib/theme";

function confirmSos(message: string, onYes: () => void) {
  if (Platform.OS === "web") {
    if (window.confirm(message)) onYes();
    return;
  }
  Alert.alert("SOS", message, [{ text: "Cancel", style: "cancel" }, { text: "SOS", style: "destructive", onPress: onYes }]);
}

// Sends an SOS to the person's accepted trusted contacts, AYLIX admins and the other person in an active Request.
// Location is attached when the phone can get it; the SOS goes out either way.
export default function SosButton({ requestId = null, compact = false }: { requestId?: string | null; compact?: boolean }) {
  const { t } = useApp();
  const [busy, setBusy] = useState(false);

  const fire = () => confirmSos(t("sos.confirm"), async () => {
    setBusy(true);
    try {
      const fix = await getFix(8000).catch(() => null);
      const id = await api.triggerSos(fix, requestId);
      router.push(`/sos/${id}`);
    } catch {
      if (Platform.OS === "web") window.alert(t("sos.failed")); else Alert.alert("SOS", t("sos.failed"));
    } finally {
      setBusy(false);
    }
  });

  if (compact) {
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={t("sos.button")} onPress={fire} disabled={busy}
        style={{ height: 44, paddingHorizontal: s(3), borderRadius: 22, backgroundColor: c.red, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 6 }}>
        {busy ? <ActivityIndicator color={c.onColor} /> : <Feather name="alert-octagon" size={18} color={c.onColor} />}
        <T color={c.onColor} style={{ fontWeight: "700" }}>SOS</T>
      </Pressable>
    );
  }
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={t("sos.button")} onPress={fire} disabled={busy}
      style={{ borderRadius: r.lg, backgroundColor: c.red, padding: s(4), flexDirection: "row", alignItems: "center", gap: s(3) }}>
      <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: "rgba(255,255,255,0.2)", alignItems: "center", justifyContent: "center" }}>
        {busy ? <ActivityIndicator color={c.onColor} /> : <Feather name="alert-octagon" size={28} color={c.onColor} />}
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <T k="title" color={c.onColor}>{t("sos.button")}</T>
        <T k="bodySm" color="rgba(255,255,255,0.9)">{t("sos.sub")}</T>
      </View>
    </Pressable>
  );
}

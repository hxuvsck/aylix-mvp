import { useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Linking } from "react-native";
import { EmergencyNumbers } from "@/components/SafetyScreen";
import { Badge, Button, Card, Center, Row, Screen, T } from "@/components/ui";
import { api, useApp } from "@/lib/app";
import { mapUrl } from "@/lib/location";
import type { SosView } from "@/lib/types";
import { c } from "@/lib/theme";

// SOS details: what the person who pressed SOS sees, and what their contacts, guide and admins see.
export default function SosScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useApp();
  const [v, setV] = useState<SosView | null | undefined>(undefined);
  const load = () => api.sosView(id).then(setV).catch(() => setV(null));
  useEffect(() => { load(); }, [id]);

  if (v === undefined) return <Center><ActivityIndicator color={c.red} /></Center>;
  if (!v) return <Screen><T>{t("sos.notFound")}</T></Screen>;
  return (
    <Screen>
      <Card style={{ borderColor: c.red }}>
        <Badge label={v.status === "open" ? t("sos.open") : t("sos.resolved")} tone={v.status === "open" ? "red" : "green"} />
        <T k="h2">{t("sos.title", { name: v.name })}</T>
        <Row label={t("sos.time")} value={new Date(v.created_at).toLocaleString()} />
        {v.accuracy_m != null && <Row label={t("sos.accuracy")} value={`± ${Math.round(v.accuracy_m)} m`} />}
        {v.lat != null && v.lng != null ? (
          <Button icon="map-pin" title={t("sos.map")} onPress={() => Linking.openURL(mapUrl(v.lat!, v.lng!))} />
        ) : (
          <T color={c.text2}>{t("sos.noLocation")}</T>
        )}
      </Card>
      <T color={c.text2}>{t("sos.callFirst")}</T>
      <EmergencyNumbers />
      {v.status === "open" && (
        <Button kind="secondary" icon="check" title={t("sos.safe")} onPress={async () => { await api.resolveSos(id).catch(() => {}); load(); }} />
      )}
    </Screen>
  );
}

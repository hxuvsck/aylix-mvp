import { router } from "expo-router";
import { useEffect, useState } from "react";
import { shareInvite } from "@/lib/referral";
import { View } from "react-native";
import { Button, Card, Field, Row, Screen, Segmented, T } from "@/components/ui";
import { api, useApp } from "@/lib/app";
import { langNames, type Lang } from "@/lib/strings";
import type { Referrals, Role } from "@/lib/types";
import { c, s } from "@/lib/theme";
import { unregisterPush } from "@/lib/push";

// SH-02 Profile + settings
export default function ProfileScreen() {
  const { t, me, lang, setLang, refreshMe } = useApp();
  const [name, setName] = useState(me?.full_name ?? "");
  useEffect(() => setName(me?.full_name ?? ""), [me?.full_name]);
  const [ref, setRef] = useState<Referrals | null>(null);
  useEffect(() => { api.referrals().then(setRef).catch(() => {}); }, [me?.id]);

  const changeLang = (l: Lang) => {
    setLang(l);
    api.updateProfile({ ui_lang: l }).catch(() => {});
  };

  return (
    <Screen>
      <Card>
        <Field label={t("profile.name")} value={name} onChangeText={setName} autoComplete="name" />
        <Button kind="secondary" title={t("profile.save")} onPress={async () => { await api.updateProfile({ full_name: name }); refreshMe(); }} />
        <Row label={t("profile.phone")} value={me?.phone ?? "—"} />
      </Card>
      {ref && (
        <Card>
          <T k="title">{t("ref.title")}</T>
          <T color={c.text2}>{t("ref.body", { goal: ref.goal })}</T>
          <View style={{ height: 8, borderRadius: 4, backgroundColor: c.neutralTint, overflow: "hidden" }}>
            <View style={{ width: `${Math.min(100, ((ref.qualified % ref.goal) / ref.goal) * 100)}%`, height: 8, backgroundColor: c.green }} />
          </View>
          <T k="bodySm" color={c.text2}>{t("ref.progress", { n: ref.qualified % ref.goal, goal: ref.goal, joined: ref.joined })}</T>
          {ref.free_requests > 0 && <T k="bodySm" color={c.green} style={{ fontWeight: "600" }}>{t("ref.freeAvail", { n: ref.free_requests })}</T>}
          <Row label={t("ref.code")} value={ref.code} />
          <Button icon="share-2" title={t("ref.share")} onPress={() => shareInvite(ref.code, t("ref.msg"))} />
        </Card>
      )}
      <Button kind="secondary" icon="users" title={t("contacts.title")} onPress={() => router.push("/contacts")} />
      <View style={{ gap: s(2) }}>
        <T k="bodySm" style={{ fontWeight: "500" }}>{t("profile.lang")}</T>
        <Segmented<Lang> value={lang} onChange={changeLang} options={(["en", "mn", "ko"] as Lang[]).map((l) => ({ value: l, label: langNames[l] }))} />
      </View>
      {api.demo && api.demoSetRole && (
        <View style={{ gap: s(2) }}>
          <T k="bodySm" style={{ fontWeight: "500" }}>{t("profile.demoRole")}</T>
          <Segmented<Role>
            value={me?.role ?? "traveler"}
            onChange={async (r) => { api.demoSetRole!(r); await refreshMe(); router.replace("/"); }}
            options={[{ value: "traveler", label: "Traveler" }, { value: "operator", label: "Operator" }, { value: "admin", label: "Admin" }]}
          />
        </View>
      )}
      <Button kind="ghost" icon="log-out" title={t("profile.signOut")} onPress={async () => { await unregisterPush(); await api.signOut(); await refreshMe(); router.replace("/welcome"); }} />
    </Screen>
  );
}

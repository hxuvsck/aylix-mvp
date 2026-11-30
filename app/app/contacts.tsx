import { useEffect, useState } from "react";
import { Share, View } from "react-native";
import { Badge, Button, Card, Field, Screen, T } from "@/components/ui";
import { api, useApp } from "@/lib/app";
import type { Contact, Invite } from "@/lib/types";
import { c, s } from "@/lib/theme";

const MAX = 5;

// Trusted contacts: up to 5 people who get an SOS alert. They must have AYLIX and accept (decision H12).
export default function Contacts() {
  const { t } = useApp();
  const [list, setList] = useState<Contact[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("+");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const load = async () => {
    await api.linkInvites().catch(() => {});
    setList(await api.contacts().catch(() => []));
    setInvites(await api.invites().catch(() => []));
  };
  useEffect(() => { load(); }, []);

  const clean = "+" + phone.replace(/\D/g, "");
  const valid = name.trim().length > 0 && /^\+\d{7,16}$/.test(clean) && list.length < MAX;

  const add = async () => {
    setBusy(true); setErr("");
    try {
      await api.addContact(name.trim(), clean);
      setName(""); setPhone("+");
      await load();
      Share.share({ message: t("contacts.inviteMsg") }).catch(() => {});
    } catch {
      setErr(t("common.error"));
    } finally {
      setBusy(false);
    }
  };

  const tone = (st: Contact["status"]) => (st === "accepted" ? "green" : st === "declined" ? "red" : "gold");

  return (
    <Screen>
      <T color={c.text2}>{t("contacts.body")}</T>
      {invites.filter((i) => i.status === "invited").map((i) => (
        <Card key={i.id} style={{ borderColor: c.blue }}>
          <T k="title">{t("contacts.asked", { name: i.owner_name })}</T>
          <View style={{ flexDirection: "row", gap: s(2) }}>
            <Button kind="green" title={t("contacts.accept")} style={{ flex: 1 }} onPress={async () => { await api.respondInvite(i.id, true); load(); }} />
            <Button kind="secondary" title={t("contacts.decline")} style={{ flex: 1 }} onPress={async () => { await api.respondInvite(i.id, false); load(); }} />
          </View>
        </Card>
      ))}
      <Card>
        <T k="title">{t("contacts.mine", { n: list.length, max: MAX })}</T>
        {list.length === 0 && <T color={c.text2}>{t("contacts.empty")}</T>}
        {list.map((x) => (
          <View key={x.id} style={{ flexDirection: "row", alignItems: "center", gap: s(2), borderTopWidth: 1, borderColor: c.hairline, paddingTop: s(2) }}>
            <View style={{ flex: 1 }}>
              <T style={{ fontWeight: "600" }}>{x.name}</T>
              <T k="bodySm" color={c.text2}>{x.phone}</T>
            </View>
            <Badge label={t(`contacts.${x.status}`)} tone={tone(x.status)} />
            <Button kind="ghost" icon="trash-2" title="" onPress={async () => { await api.removeContact(x.id); load(); }} />
          </View>
        ))}
      </Card>
      {list.length < MAX && (
        <Card>
          <T k="title">{t("contacts.add")}</T>
          <Field label={t("contacts.name")} value={name} onChangeText={setName} autoComplete="name" />
          <Field label={t("contacts.phone")} value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="+976 9911 2233" error={err} />
          <Button title={t("contacts.addBtn")} disabled={!valid} loading={busy} onPress={add} />
        </Card>
      )}
    </Screen>
  );
}

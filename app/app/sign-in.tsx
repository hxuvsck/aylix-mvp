import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { Button, Check, Field, Screen, T } from "@/components/ui";
import { api, useApp } from "@/lib/app";
import { savePendingReferral } from "@/lib/referral";
import { c, s } from "@/lib/theme";

// TR-02 Sign up / sign in (phone, any country code)
export default function SignIn() {
  const { t } = useApp();
  const [cc, setCc] = useState("+");
  const [num, setNum] = useState("");
  const [adult, setAdult] = useState(false);
  const [terms, setTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [invite, setInvite] = useState("");
  const digits = num.replace(/\D/g, "").replace(/^0/, "");
  const code = "+" + cc.replace(/\D/g, "");
  const phone = `${code}${digits}`;
  const valid = /^\+\d{1,4}$/.test(code) && digits.length >= 6 && adult && terms;

  const send = async () => {
    setBusy(true); setErr("");
    try {
      await savePendingReferral(invite);
      await api.sendCode(phone);
      router.push({ pathname: "/verify", params: { phone } });
    } catch {
      setErr(t("common.error"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen footer={<Button title={t("auth.send")} disabled={!valid} loading={busy} onPress={send} />}>
      <View style={{ gap: s(2) }}>
        <T k="h1">{t("auth.title")}</T>
        <T color={c.text2}>{t("auth.body")}</T>
      </View>
      <Field label={t("auth.country")} value={cc} onChangeText={setCc} keyboardType="phone-pad" placeholder="+1" hint={t("auth.countryHint")} />
      <Field label={t("auth.phone")} value={num} onChangeText={setNum} keyboardType="phone-pad" autoComplete="tel" placeholder="555 123 4567" error={err} />
      <Field label={t("auth.invite")} value={invite} onChangeText={(v) => setInvite(v.toUpperCase())} autoCapitalize="characters" hint={t("auth.inviteHint")} maxLength={8} />
      <View>
        <Check checked={adult} onChange={setAdult} label={t("auth.adult")} />
        <Check checked={terms} onChange={setTerms} label={t("auth.terms")} />
      </View>
    </Screen>
  );
}

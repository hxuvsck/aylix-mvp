import { Redirect, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { api, useApp } from "@/lib/app";
import { savePendingReferral } from "@/lib/referral";

// aylix://r/CODE or https://aylix.io/r/CODE: keep the code until the person has an account, then claim it.
export default function Referral() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const { me } = useApp();
  const [done, setDone] = useState(false);
  useEffect(() => {
    const c = String(code ?? "").toUpperCase();
    (me ? api.claimReferral(c).catch(() => false) : savePendingReferral(c)).finally(() => setDone(true));
  }, [code, me?.id]);
  return done ? <Redirect href="/" /> : null;
}

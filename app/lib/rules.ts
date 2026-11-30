// Launch rules (worldwide, decisions B2 and H). The database (app_settings) is the source of truth; these are for display.
export const PRICE_USD_CENTS = 700; // $7 per Request
export const OPERATOR_SHARE = 0.8;
export const ACCEPT_MIN = 5;
export const SEARCH_MIN = 10;

export const usd = (cents: number) => {
  const d = Math.round(cents) / 100;
  return `$${d % 1 === 0 ? d.toLocaleString("en-US") : d.toFixed(2)}`;
};

const EMERGENCY = [
  "emergency", "ambulance", "police", "bleeding", "chest pain", "unconscious", "fire", "attack", "suicide", "overdose", "can't breathe",
  "яаралтай", "түргэн тусламж", "цагдаа", "гал", "цус", "ухаан алдсан", "амьсгал", "зодсон",
  "응급", "구급차", "경찰", "화재", "피가", "의식", "숨을",
];

export function looksLikeEmergency(text: string) {
  const t = text.toLowerCase();
  return EMERGENCY.some((w) => t.includes(w));
}

// Worldwide: 112 works from most mobile phones; 911 in the US and Canada. The local number is always first choice.
export const EMERGENCY_NUMBERS = [
  { n: "112", k: "intl" },
  { n: "911", k: "usca" },
] as const;

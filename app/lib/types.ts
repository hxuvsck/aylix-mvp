import type { Lang } from "./strings";

export type Role = "traveler" | "operator" | "admin";
export type HelpType = "navigation" | "translation" | "local";
export type RequestStatus =
  | "awaiting_payment" | "searching" | "matched" | "closed_solved" | "under_review" | "closed" | "refunded" | "cancelled";

export type Me = { id: string; role: Role; phone: string | null; full_name: string | null; ui_lang: Lang };

export type Request = {
  id: string;
  code: string;
  created_at: string;
  traveler_id: string;
  operator_id: string | null;
  status: RequestStatus;
  help_type: HelpType;
  description: string;
  language: "mn" | "ko" | "en";
  city: string;
  district: string | null;
  price_usd_cents: number;
  searching_since: string | null;
  matched_at: string | null;
  closed_at: string | null;
  rematch_used: boolean;
  refund_pct: number | null;
  decision_note: string | null;
  not_solved_reason?: string | null;
};

export type Message = {
  id: number; request_id: string; sender_id: string | null; body: string; created_at: string;
  kind?: "text" | "image" | "location"; image_path?: string | null; lat?: number | null; lng?: number | null;
};

export type Photo = { base64: string; mime: string };

export type Offer = { request_id: string; offered_at: string; request: Request };

export type OperatorState = { status: string; online: boolean; languages: string[] } | null;

export type PayoutItem = { request_id: string; amount_usd_cents: number; release_at: string; status: "on_hold" | "ready" | "paid" };

export type Application = { id: string; created_at: string; full_name: string; contact: string; city: string; area: string; review_status: string };

export type NewRequest = { help_type: HelpType; description: string; language: "mn" | "ko" | "en"; city: string; district: string | null };

export type Fix = { lat: number; lng: number; accuracy: number | null; city: string | null };
export type Contact = { id: number; name: string; phone: string; status: "invited" | "accepted" | "declined" };
export type Invite = { id: number; owner_name: string; status: "invited" | "accepted" | "declined" };
export type SosView = { name: string; lat: number | null; lng: number | null; accuracy_m: number | null; created_at: string; status: "open" | "resolved" };
export type Referrals = { code: string; joined: number; qualified: number; goal: number; free_requests: number };

export type Unsub = () => void;

export interface Api {
  demo: boolean;
  me(): Promise<Me | null>;
  onAuth(cb: () => void): Unsub;
  sendCode(phone: string): Promise<void>;
  verifyCode(phone: string, code: string, lang: Lang): Promise<void>;
  signOut(): Promise<void>;
  updateProfile(p: Partial<Pick<Me, "full_name" | "ui_lang">>): Promise<void>;

  createRequest(r: NewRequest): Promise<Request>;
  submitPayment(id: string, provider: "stripe" | "crypto", ref: string): Promise<void>;
  getRequest(id: string): Promise<Request>;
  myRequests(): Promise<Request[]>;
  messages(id: string): Promise<Message[]>;
  watchRequest(id: string, cb: () => void): Unsub;
  sendMessage(id: string, body: string): Promise<void>;
  sendPhoto(id: string, photo: Photo): Promise<void>;
  photoUrl(path: string): Promise<string>;
  sendLocation(id: string, lat: number, lng: number): Promise<void>;
  savePushToken(token: string, platform: string): Promise<void>;
  removePushToken(token: string): Promise<void>;

  recordLocation(kind: "request_start" | "online" | "in_person", requestId: string | null, fix: Fix): Promise<void>;
  triggerSos(fix: Fix | null, requestId: string | null): Promise<string>;
  sosView(id: string): Promise<SosView | null>;
  resolveSos(id: string): Promise<void>;
  contacts(): Promise<Contact[]>;
  addContact(name: string, phone: string): Promise<void>;
  removeContact(id: number): Promise<void>;
  invites(): Promise<Invite[]>;
  respondInvite(id: number, accept: boolean): Promise<void>;
  linkInvites(): Promise<void>;
  referrals(): Promise<Referrals | null>;
  claimReferral(code: string): Promise<boolean>;
  useFreeRequest(id: string): Promise<void>;
  rematch(id: string): Promise<void>;
  close(id: string, outcome: "solved" | "not_solved", reason?: string): Promise<void>;
  rate(id: string, stars: number, tags: string[], review: string): Promise<void>;
  partnerName(id: string): Promise<string>;

  operatorState(): Promise<OperatorState>;
  setOnline(on: boolean): Promise<void>;
  pendingOffer(): Promise<Offer | null>;
  watchOffers(cb: () => void): Unsub;
  respondOffer(id: string, accept: boolean): Promise<void>;
  activeOperatorRequest(): Promise<Request | null>;
  payouts(): Promise<PayoutItem[]>;

  adminRequests(status: RequestStatus[]): Promise<Request[]>;
  adminConfirmPayment(id: string): Promise<void>;
  adminDecide(id: string, pct: 0 | 50 | 100, note: string): Promise<void>;
  adminApplications(): Promise<Application[]>;
  demoSetRole?(role: Role): void;
}

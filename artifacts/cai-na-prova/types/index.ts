export type UserRole = "parent" | "teacher";

export type EducationLevel = "fundamental1" | "fundamental2" | "ensino-medio";

export interface AppUser {
  uid: string;
  name: string;
  email: string;
  role: UserRole;
  createdAt: number;
  photoUrl?: string;
  /**
   * Server-managed rating a parent/responsável has received from teachers,
   * mirrored from Postgres for display only (locked by Firestore rules). The
   * authoritative figure is read from `GET /students/{id}/rating`.
   */
  studentRating?: number;
  studentReviewCount?: number;
}

export interface AvailabilitySlot {
  start: string;
  end: string;
}

export interface DayAvailability {
  day: string;
  active: boolean;
  slots: AvailabilitySlot[];
}

export interface Teacher {
  uid: string;
  name: string;
  subjects: string[];
  educationLevels: EducationLevel[];
  grades: string[];
  description: string;
  availability: DayAvailability[];
  /**
   * Server-managed reputation fields, mirrored from Postgres for display only.
   * Clients never write these (locked by Firestore rules); they may be absent
   * for a teacher with no reviews yet.
   */
  rating?: number;
  reviewCount?: number;
  /**
   * Reputation-derived price (reais), mirrored for reference only. The charged
   * price is always recomputed server-side from `rating` via @workspace/pricing.
   */
  pricePerHour?: number;
  photoUrl?: string;
}

export type BookingStatus =
  | "awaiting_payment"
  | "awaiting_teacher_confirmation"
  | "confirmed"
  | "cancelled"
  | "refunded"
  | "completed";

export interface Booking {
  id: string;
  parentId: string;
  parentName: string;
  teacherId: string;
  teacherName: string;
  subject: string;
  content: string;
  notes?: string;
  date: string;
  time: string;
  status: BookingStatus;
  meetLink?: string;
  amountCents?: number;
  currency?: string;
  cancelledBy?: "parent" | "teacher" | "system" | null;
  /** Set once the parent has reviewed a completed lesson (mirrored by server). */
  reviewed?: boolean;
  /** The star rating the parent left for this lesson (mirrored by server). */
  rating?: number;
  /** Set once the teacher has rated the student for this lesson (mirrored). */
  studentReviewed?: boolean;
  /** The star rating the teacher left for the student (mirrored by server). */
  studentRating?: number;
  createdAt: number;
}

export const SUBJECTS = [
  "Matemática",
  "Português",
  "Física",
  "Química",
  "Biologia",
  "História",
  "Geografia",
  "Inglês",
  "Espanhol",
  "Redação",
];

export const WEEKDAYS = [
  "Segunda",
  "Terça",
  "Quarta",
  "Quinta",
  "Sexta",
  "Sábado",
  "Domingo",
];

export const EDUCATION_LEVELS: Record<
  EducationLevel,
  { label: string; grades: string[] }
> = {
  fundamental1: {
    label: "Fundamental I",
    grades: ["1º ano", "2º ano", "3º ano", "4º ano", "5º ano"],
  },
  fundamental2: {
    label: "Fundamental II",
    grades: ["6º ano", "7º ano", "8º ano", "9º ano"],
  },
  "ensino-medio": {
    label: "Ensino Médio",
    grades: ["1º EM", "2º EM", "3º EM"],
  },
};

export function generateTimeSlots(slots: AvailabilitySlot[]): string[] {
  const times: string[] = [];
  for (const slot of slots) {
    const [startH, startM] = slot.start.split(":").map(Number);
    const [endH, endM] = slot.end.split(":").map(Number);
    let current = startH * 60 + startM;
    const end = endH * 60 + endM;
    while (current + 60 <= end) {
      const h = Math.floor(current / 60)
        .toString()
        .padStart(2, "0");
      const m = (current % 60).toString().padStart(2, "0");
      times.push(`${h}:${m}`);
      current += 60;
    }
  }
  return times;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  isSystem?: boolean;
  meetLink?: string;
  createdAt: number;
}

export function defaultAvailability(): DayAvailability[] {
  return WEEKDAYS.map((day) => ({
    day,
    active: false,
    slots: [{ start: "08:00", end: "18:00" }],
  }));
}

import { eq } from "drizzle-orm";
import { getDb, getPool } from "../src/db";
import {
  events,
  judgePanelAssignments,
  judges,
  panels,
  participants,
  scores,
  tracks,
} from "../src/db/schema";
import { hashPassword } from "../src/lib/password";
import type { Stage } from "../src/lib/schemas";

const TARGET_EVENT_ID = process.env.SEED_EVENT_ID || "T3f_olMuxJG3";
const DEMO_JUDGE_PASSWORD = "JudgePass123!";

const DEMO_STAGES: Stage[] = [
  {
    id: "stage_r1",
    name: "Round 1 — Preliminary",
    enabled: true,
    criteria: [
      { id: "c_innov", name: "Innovation", maxPoints: 30 },
      { id: "c_tech", name: "Technical Depth", maxPoints: 40 },
      { id: "c_pres", name: "Presentation", maxPoints: 30 },
    ],
  },
  {
    id: "stage_r2",
    name: "Round 2 — Finals",
    enabled: true,
    criteria: [
      { id: "c_impact", name: "Impact", maxPoints: 40 },
      { id: "c_exec", name: "Execution", maxPoints: 40 },
      { id: "c_pitch", name: "Pitch", maxPoints: 20 },
    ],
  },
];

const DEMO_TRACKS = [
  { id: "trk_demo_a", name: "Track A — AI & Software", sortOrder: 0 },
  { id: "trk_demo_b", name: "Track B — IoT & Hardware", sortOrder: 1 },
  { id: "trk_demo_c", name: "Track C — Open Innovation", sortOrder: 2 },
];

const DEMO_PANELS = [
  { id: "pnl_demo_a1", trackId: "trk_demo_a", name: "Panel A1", maxCapacity: 10, sortOrder: 0 },
  { id: "pnl_demo_a2", trackId: "trk_demo_a", name: "Panel A2", maxCapacity: 10, sortOrder: 1 },
  { id: "pnl_demo_b1", trackId: "trk_demo_b", name: "Panel B1", maxCapacity: 10, sortOrder: 0 },
  { id: "pnl_demo_b2", trackId: "trk_demo_b", name: "Panel B2", maxCapacity: 10, sortOrder: 1 },
  { id: "pnl_demo_c1", trackId: "trk_demo_c", name: "Panel C1", maxCapacity: 10, sortOrder: 0 },
];

interface SeedTeam {
  id: string;
  reg: string;
  name: string;
  title: string;
  category: string;
  members: string[];
  trackId: string | null;
  panelId: string | null;
  table: number;
}

const DEMO_TEAMS: SeedTeam[] = [
  // Track A · Panel A1 (7 teams)
  { id: "p_demo_01", reg: "A101", name: "NeuralForge", title: "Adaptive Exam Prep Copilot", category: "Technology", members: ["Aarav Mehta", "Diya Nair", "Rohan Iyer"], trackId: "trk_demo_a", panelId: "pnl_demo_a1", table: 1 },
  { id: "p_demo_02", reg: "A102", name: "SyntaxSquad", title: "Voice-First Code Reviewer", category: "Engineering", members: ["Sneha Kapoor", "Vikash Kumar"], trackId: "trk_demo_a", panelId: "pnl_demo_a1", table: 2 },
  { id: "p_demo_03", reg: "A103", name: "MediPulse AI", title: "Retinal Scan Triage Assistant", category: "Science", members: ["Anjali Rao", "Kabir Sharma", "Tanvi Joshi"], trackId: "trk_demo_a", panelId: "pnl_demo_a1", table: 3 },
  { id: "p_demo_04", reg: "A104", name: "ByteBridge", title: "Regional Language PDF Summarizer", category: "Technology", members: ["Pranav Das", "Ishita Verma"], trackId: "trk_demo_a", panelId: "pnl_demo_a1", table: 4 },
  { id: "p_demo_05", reg: "A105", name: "DeepSight", title: "Traffic Sign Anomaly Detector", category: "Technology", members: ["Karan Singh", "Neha Gupta", "Siddharth Pal"], trackId: "trk_demo_a", panelId: "pnl_demo_a1", table: 5 },
  { id: "p_demo_06", reg: "A106", name: "CortexLab", title: "Offline Classroom Quiz Engine", category: "Mathematics", members: ["Meera Krishnan", "Aditya Menon"], trackId: "trk_demo_a", panelId: "pnl_demo_a1", table: 6 },
  { id: "p_demo_07", reg: "A107", name: "PromptCraft", title: "Automated Bug Triage Router", category: "Technology", members: ["Rahul Bose", "Shreya Sen"], trackId: "trk_demo_a", panelId: "pnl_demo_a1", table: 7 },

  // Track A · Panel A2 (7 teams)
  { id: "p_demo_08", reg: "A201", name: "VisionaryML", title: "Sign Language Live Captions", category: "Technology", members: ["Pooja Patel", "Harsh Joshi", "Ritu Malik"], trackId: "trk_demo_a", panelId: "pnl_demo_a2", table: 8 },
  { id: "p_demo_09", reg: "A202", name: "AlgoRhythm", title: "Campus Shuttle ETA Predictor", category: "Mathematics", members: ["Devansh Mishra", "Kavya Reddy"], trackId: "trk_demo_a", panelId: "pnl_demo_a2", table: 9 },
  { id: "p_demo_10", reg: "A203", name: "FinGuard", title: "UPI Phishing Message Detector", category: "Technology", members: ["Sanya Arora", "Nikhil Jain"], trackId: "trk_demo_a", panelId: "pnl_demo_a2", table: 10 },
  { id: "p_demo_11", reg: "A204", name: "AgriLens", title: "Crop Disease Leaf Classifier", category: "Science", members: ["Manish Yadav", "Bhavna Kulkarni", "Omkar Patil"], trackId: "trk_demo_a", panelId: "pnl_demo_a2", table: 11 },
  { id: "p_demo_12", reg: "A205", name: "DocuMind", title: "Legal Clause Risk Highlighter", category: "Technology", members: ["Ritika Bansal", "Yash Agrawal"], trackId: "trk_demo_a", panelId: "pnl_demo_a2", table: 12 },
  { id: "p_demo_13", reg: "A206", name: "EduSpark", title: "Spaced Repetition Flashcard AI", category: "Mathematics", members: ["Varun Chopra", "Nandini Pillai"], trackId: "trk_demo_a", panelId: "pnl_demo_a2", table: 13 },
  { id: "p_demo_14", reg: "A207", name: "CloudPulse", title: "Server Log Anomaly Dashboard", category: "Engineering", members: ["Tushar Khanna", "Simran Kaur"], trackId: "trk_demo_a", panelId: "pnl_demo_a2", table: 14 },

  // Track B · Panel B1 (6 teams)
  { id: "p_demo_15", reg: "B101", name: "VoltMakers", title: "Smart Hostel Energy Limiter", category: "Engineering", members: ["Arjun Reddy", "Shruti Desai", "Kunal Shah"], trackId: "trk_demo_b", panelId: "pnl_demo_b1", table: 15 },
  { id: "p_demo_16", reg: "B102", name: "AquaSense", title: "Overhead Tank Leak Sensor", category: "Engineering", members: ["Mayank Tiwari", "Garima Saxena"], trackId: "trk_demo_b", panelId: "pnl_demo_b1", table: 16 },
  { id: "p_demo_17", reg: "B103", name: "RoboReach", title: "Low-Cost Braille Display", category: "Engineering", members: ["Deepak Nair", "Swati Iyer", "Akash Verma"], trackId: "trk_demo_b", panelId: "pnl_demo_b1", table: 17 },
  { id: "p_demo_18", reg: "B104", name: "ThermalMesh", title: "Cold-Chain Vaccine Monitor", category: "Science", members: ["Riya Chatterjee", "Saurabh Jain"], trackId: "trk_demo_b", panelId: "pnl_demo_b1", table: 18 },
  { id: "p_demo_19", reg: "B105", name: "AirGuard", title: "Portable PM2.5 Campus Node", category: "Science", members: ["Kartik Bhat", "Aishwarya Rao"], trackId: "trk_demo_b", panelId: "pnl_demo_b1", table: 19 },
  { id: "p_demo_20", reg: "B106", name: "DriveSafe", title: "Driver Drowsiness IR Helmet", category: "Engineering", members: ["Gaurav Rawat", "Pallavi Singh"], trackId: "trk_demo_b", panelId: "pnl_demo_b1", table: 20 },

  // Track B · Panel B2 (6 teams)
  { id: "p_demo_21", reg: "B201", name: "SoilSync", title: "LoRa Automated Drip Valve", category: "Science", members: ["Hitesh Sharma", "Divya Menon", "Pankaj Kumar"], trackId: "trk_demo_b", panelId: "pnl_demo_b2", table: 21 },
  { id: "p_demo_22", reg: "B202", name: "SoundBeacon", title: "Wearable Haptic Siren Alert", category: "Engineering", members: ["Ankita Das", "Rajesh Pillai"], trackId: "trk_demo_b", panelId: "pnl_demo_b2", table: 22 },
  { id: "p_demo_23", reg: "B203", name: "GridNode", title: "Solar Micro-Inverter Telemetry", category: "Engineering", members: ["Vivek Hegde", "Nisha Kumari"], trackId: "trk_demo_b", panelId: "pnl_demo_b2", table: 23 },
  { id: "p_demo_24", reg: "B204", name: "ParkWise", title: "Ultrasonic Slot Finder", category: "Technology", members: ["Sumit Saini", "Aditi Kapoor"], trackId: "trk_demo_b", panelId: "pnl_demo_b2", table: 24 },
  { id: "p_demo_25", reg: "B205", name: "FireWatch", title: "MQ-2 Kitchen Gas Cutoff", category: "Engineering", members: ["Tarun Malik", "Kritika Jain"], trackId: "trk_demo_b", panelId: "pnl_demo_b2", table: 25 },
  { id: "p_demo_26", reg: "B206", name: "PulseBand", title: "SOS Fall-Detection Wristband", category: "Science", members: ["Mohit Agrawal", "Jyoti Nair"], trackId: "trk_demo_b", panelId: "pnl_demo_b2", table: 26 },

  // Track C · Panel C1 (6 teams)
  { id: "p_demo_27", reg: "C101", name: "CivicLoop", title: "Pothole Photo Ticket Tracker", category: "Technology", members: ["Suresh Babu", "Preeti Sharma", "Ajay Kumar"], trackId: "trk_demo_c", panelId: "pnl_demo_c1", table: 27 },
  { id: "p_demo_28", reg: "C102", name: "FoodBridge", title: "Surplus Mess Meal Redistribution", category: "Science", members: ["Meghna Roy", "Dhruv Verma"], trackId: "trk_demo_c", panelId: "pnl_demo_c1", table: 28 },
  { id: "p_demo_29", reg: "C103", name: "SplitWiseCampus", title: "Zero-Fee Club Expense Ledger", category: "Mathematics", members: ["Raghav Goyal", "Ishaan Patel"], trackId: "trk_demo_c", panelId: "pnl_demo_c1", table: 29 },
  { id: "p_demo_30", reg: "C104", name: "GreenCredits", title: "Plastic Recycling Rewards App", category: "Science", members: ["Tanya Malhotra", "Shivam Tiwari"], trackId: "trk_demo_c", panelId: "pnl_demo_c1", table: 30 },
  { id: "p_demo_31", reg: "C105", name: "AccessMap", title: "Wheelchair Ramp Campus Map", category: "Engineering", members: ["Komal Singh", "Ashwin Nair"], trackId: "trk_demo_c", panelId: "pnl_demo_c1", table: 31 },
  { id: "p_demo_32", reg: "C106", name: "BookSwap", title: "Semester Textbook Exchange", category: "Technology", members: ["Vanshika Gupta", "Arpit Joshi"], trackId: "trk_demo_c", panelId: "pnl_demo_c1", table: 32 },

  // Track A with NO panel yet (4 teams — great for testing Auto-Distribute!)
  { id: "p_demo_33", reg: "A301", name: "AutoQueue", title: "Canteen Wait-Time Predictor", category: "Technology", members: ["Rehan Khan", "Smita Das"], trackId: "trk_demo_a", panelId: null, table: 33 },
  { id: "p_demo_34", reg: "A302", name: "NoteGenie", title: "Lecture Slide Mindmap Builder", category: "Technology", members: ["Chaitanya Rao", "Mansi Kulkarni"], trackId: "trk_demo_a", panelId: null, table: 34 },
  { id: "p_demo_35", reg: "A303", name: "SafeWalk", title: "Late-Night Campus Buddy Routing", category: "Technology", members: ["Farhan Ali", "Payal Mishra"], trackId: "trk_demo_a", panelId: null, table: 35 },
  { id: "p_demo_36", reg: "A304", name: "MathLens", title: "Handwritten Equation Step Solver", category: "Mathematics", members: ["Nitin Verma", "Sonal Jain"], trackId: "trk_demo_a", panelId: null, table: 36 },

  // Completely unassigned (4 teams — great for testing Bulk Move!)
  { id: "p_demo_37", reg: "U401", name: "NovaCrew", title: "Smart Library Seat Finder", category: "Technology", members: ["Aryan Kapoor", "Vidhi Shah"], trackId: null, panelId: null, table: 37 },
  { id: "p_demo_38", reg: "U402", name: "PixelForge", title: "AR Chemistry Lab Models", category: "Science", members: ["Kriti Sen", "Abhishek Roy"], trackId: null, panelId: null, table: 38 },
  { id: "p_demo_39", reg: "U403", name: "EcoLoop", title: "Compost Bin Moisture Alert", category: "Engineering", members: ["Rishi Patel", "Mitali Desai"], trackId: null, panelId: null, table: 39 },
  { id: "p_demo_40", reg: "U404", name: "CodeMentor", title: "Peer PR Walkthrough Board", category: "Technology", members: ["Jayant Sharma", "Anusha Iyer"], trackId: null, panelId: null, table: 40 },
];

const DEMO_JUDGES = [
  { id: "j_demo_rao", displayName: "Dr. Rao", username: "dr-rao", status: "approved", source: "account", panelIds: ["pnl_demo_a1"] },
  { id: "j_demo_priya", displayName: "Ms. Priya", username: "ms-priya", status: "approved", source: "account", panelIds: ["pnl_demo_a1"] },
  { id: "j_demo_meena", displayName: "Prof. Meena", username: "prof-meena", status: "approved", source: "account", panelIds: ["pnl_demo_a2"] },
  { id: "j_demo_karthik", displayName: "Mr. Karthik", username: "mr-karthik", status: "approved", source: "account", panelIds: ["pnl_demo_b1"] },
  { id: "j_demo_ananya", displayName: "Dr. Ananya", username: "dr-ananya", status: "approved", source: "account", panelIds: ["pnl_demo_b2"] },
  { id: "j_demo_vikram", displayName: "Mr. Vikram", username: "mr-vikram", status: "approved", source: "account", panelIds: ["pnl_demo_c1"] },
  { id: "j_demo_arjun", displayName: "Mr. Arjun (Reserve)", username: "arjun-spare", status: "approved", source: "account", panelIds: [] },
  { id: "j_demo_pending", displayName: "Guest Judge (QR Request)", username: null, status: "pending", source: "shared_qr", panelIds: [] },
];

function makeScore(
  eventId: string,
  judgeId: string,
  judgeName: string,
  stageId: string,
  participantId: string,
  c1: number,
  c2: number,
  c3: number,
  feedback: string,
) {
  const criteriaScores: Record<string, number> =
    stageId === "stage_r1"
      ? { c_innov: c1, c_tech: c2, c_pres: c3 }
      : { c_impact: c1, c_exec: c2, c_pitch: c3 };
  return {
    id: `${eventId}:${judgeId}:${stageId}:${participantId}`,
    eventId,
    participantId,
    judgeId,
    judgeName,
    stageId,
    criteriaScores,
    feedback,
    total: c1 + c2 + c3,
    noShow: false,
    revision: 1,
  };
}

async function main() {
  const db = getDb();
  const [eventRow] = await db
    .select()
    .from(events)
    .where(eq(events.id, TARGET_EVENT_ID))
    .limit(1);

  if (!eventRow) {
    throw new Error(`Event ${TARGET_EVENT_ID} not found.`);
  }

  // Ensure stages exist so scoring works out of the box
  if (!eventRow.stages || eventRow.stages.length === 0) {
    await db
      .update(events)
      .set({ stages: DEMO_STAGES, leaderboardMode: "live" })
      .where(eq(events.id, TARGET_EVENT_ID));
  }

  // Tracks
  for (const t of DEMO_TRACKS) {
    await db
      .insert(tracks)
      .values({ ...t, eventId: TARGET_EVENT_ID })
      .onConflictDoNothing();
  }

  // Panels
  for (const p of DEMO_PANELS) {
    await db
      .insert(panels)
      .values({ ...p, eventId: TARGET_EVENT_ID })
      .onConflictDoNothing();
  }

  // Participants
  for (const team of DEMO_TEAMS) {
    await db
      .insert(participants)
      .values({
        id: team.id,
        eventId: TARGET_EVENT_ID,
        trackId: team.trackId,
        panelId: team.panelId,
        name: team.name,
        projectTitle: team.title,
        type: "team",
        members: team.members,
        projectCategory: team.category,
        registrationNumber: team.reg,
        tableNumber: team.table,
        locationNumber: team.table,
      })
      .onConflictDoNothing();
  }

  // Judges
  const passwordHash = await hashPassword(DEMO_JUDGE_PASSWORD);
  const now = new Date();
  const panelTrackMap = new Map(DEMO_PANELS.map((p) => [p.id, p.trackId]));

  for (const j of DEMO_JUDGES) {
    await db
      .insert(judges)
      .values({
        id: j.id,
        eventId: TARGET_EVENT_ID,
        displayName: j.displayName,
        username: j.username,
        passwordHash: j.username ? passwordHash : null,
        status: j.status,
        source: j.source,
        assignedStageIds: [],
        approvedAt: j.status === "approved" ? now : null,
      })
      .onConflictDoNothing();

    for (const pid of j.panelIds) {
      await db
        .insert(judgePanelAssignments)
        .values({
          eventId: TARGET_EVENT_ID,
          judgeId: j.id,
          trackId: panelTrackMap.get(pid)!,
          panelId: pid,
        })
        .onConflictDoNothing();
    }
  }

  // Realistic Round 1 scores (so Overall, Track, Panel leaderboards & Live Board bars show data)
  const demoScores = [
    // Panel A1 — Dr. Rao (6/7)
    makeScore(TARGET_EVENT_ID, "j_demo_rao", "Dr. Rao", "stage_r1", "p_demo_01", 27, 36, 26, "Strong prototype and clear demo."),
    makeScore(TARGET_EVENT_ID, "j_demo_rao", "Dr. Rao", "stage_r1", "p_demo_02", 24, 33, 25, "Useful dev tool; polish UX."),
    makeScore(TARGET_EVENT_ID, "j_demo_rao", "Dr. Rao", "stage_r1", "p_demo_03", 28, 37, 27, "High clinical impact potential."),
    makeScore(TARGET_EVENT_ID, "j_demo_rao", "Dr. Rao", "stage_r1", "p_demo_04", 22, 29, 23, "Good regional language focus."),
    makeScore(TARGET_EVENT_ID, "j_demo_rao", "Dr. Rao", "stage_r1", "p_demo_05", 25, 34, 24, "Solid computer vision pipeline."),
    makeScore(TARGET_EVENT_ID, "j_demo_rao", "Dr. Rao", "stage_r1", "p_demo_06", 21, 28, 22, "Works well offline."),

    // Panel A1 — Ms. Priya (5/7)
    makeScore(TARGET_EVENT_ID, "j_demo_priya", "Ms. Priya", "stage_r1", "p_demo_01", 26, 35, 28, "Very polished pitch."),
    makeScore(TARGET_EVENT_ID, "j_demo_priya", "Ms. Priya", "stage_r1", "p_demo_02", 23, 30, 24, "Good problem statement."),
    makeScore(TARGET_EVENT_ID, "j_demo_priya", "Ms. Priya", "stage_r1", "p_demo_03", 29, 38, 28, "Standout accuracy metrics."),
    makeScore(TARGET_EVENT_ID, "j_demo_priya", "Ms. Priya", "stage_r1", "p_demo_04", 24, 31, 25, "Practical for students."),
    makeScore(TARGET_EVENT_ID, "j_demo_priya", "Ms. Priya", "stage_r1", "p_demo_05", 22, 32, 23, "Needs night-time testing."),

    // Panel A2 — Prof. Meena (3/7 — behind, visible bottleneck on Live Board!)
    makeScore(TARGET_EVENT_ID, "j_demo_meena", "Prof. Meena", "stage_r1", "p_demo_08", 27, 35, 27, "Accessible and thoughtful."),
    makeScore(TARGET_EVENT_ID, "j_demo_meena", "Prof. Meena", "stage_r1", "p_demo_09", 23, 30, 24, "Nice campus utility."),
    makeScore(TARGET_EVENT_ID, "j_demo_meena", "Prof. Meena", "stage_r1", "p_demo_10", 26, 34, 26, "Strong security relevance."),

    // Panel B1 — Mr. Karthik (6/6 — 100% complete, ready to shuffle!)
    makeScore(TARGET_EVENT_ID, "j_demo_karthik", "Mr. Karthik", "stage_r1", "p_demo_15", 25, 35, 25, "Measurable power savings."),
    makeScore(TARGET_EVENT_ID, "j_demo_karthik", "Mr. Karthik", "stage_r1", "p_demo_16", 22, 29, 22, "Simple reliable hardware."),
    makeScore(TARGET_EVENT_ID, "j_demo_karthik", "Mr. Karthik", "stage_r1", "p_demo_17", 29, 38, 29, "Remarkable accessibility build."),
    makeScore(TARGET_EVENT_ID, "j_demo_karthik", "Mr. Karthik", "stage_r1", "p_demo_18", 26, 33, 25, "Practical healthcare logistics."),
    makeScore(TARGET_EVENT_ID, "j_demo_karthik", "Mr. Karthik", "stage_r1", "p_demo_19", 24, 31, 24, "Clean calibration data."),
    makeScore(TARGET_EVENT_ID, "j_demo_karthik", "Mr. Karthik", "stage_r1", "p_demo_20", 23, 32, 23, "Good safety concept."),

    // Panel B2 — Dr. Ananya (4/6)
    makeScore(TARGET_EVENT_ID, "j_demo_ananya", "Dr. Ananya", "stage_r1", "p_demo_21", 26, 36, 26, "Robust LoRa range."),
    makeScore(TARGET_EVENT_ID, "j_demo_ananya", "Dr. Ananya", "stage_r1", "p_demo_22", 24, 31, 25, "Clear haptic feedback."),
    makeScore(TARGET_EVENT_ID, "j_demo_ananya", "Dr. Ananya", "stage_r1", "p_demo_23", 25, 34, 24, "Well-documented PCB."),
    makeScore(TARGET_EVENT_ID, "j_demo_ananya", "Dr. Ananya", "stage_r1", "p_demo_24", 21, 27, 22, "Good prototype scope."),

    // Panel C1 — Mr. Vikram (5/6)
    makeScore(TARGET_EVENT_ID, "j_demo_vikram", "Mr. Vikram", "stage_r1", "p_demo_27", 25, 32, 27, "Strong civic impact."),
    makeScore(TARGET_EVENT_ID, "j_demo_vikram", "Mr. Vikram", "stage_r1", "p_demo_28", 27, 34, 28, "Ready for campus rollout."),
    makeScore(TARGET_EVENT_ID, "j_demo_vikram", "Mr. Vikram", "stage_r1", "p_demo_29", 22, 28, 24, "Clear ledger design."),
    makeScore(TARGET_EVENT_ID, "j_demo_vikram", "Mr. Vikram", "stage_r1", "p_demo_30", 24, 31, 25, "Good incentive loop."),
    makeScore(TARGET_EVENT_ID, "j_demo_vikram", "Mr. Vikram", "stage_r1", "p_demo_31", 28, 35, 27, "Inclusive and well-researched."),
  ];

  for (const s of demoScores) {
    await db.insert(scores).values(s).onConflictDoNothing();
  }

  console.log(
    JSON.stringify({
      ok: true,
      eventId: TARGET_EVENT_ID,
      eventName: eventRow.name,
      tracks: DEMO_TRACKS.length,
      panels: DEMO_PANELS.length,
      participants: DEMO_TEAMS.length,
      judges: DEMO_JUDGES.length,
      scores: demoScores.length,
      demoJudgePassword: DEMO_JUDGE_PASSWORD,
    }, null, 2),
  );
}

main()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await getPool().end();
  });

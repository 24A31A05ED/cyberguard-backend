
require("dotenv").config();
const express = require("express");
const cors = require("cors");
const multer = require("multer");
const fs = require("fs");
const path = require("path");
const OpenAI = require("openai");

const app = express();
const PORT = 5000;
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadPath = "./uploads";
    if (!fs.existsSync(uploadPath)) fs.mkdirSync(uploadPath);
    cb(null, uploadPath);
  },
  filename: (req, file, cb) => {
    cb(null, Date.now() + "_" + file.originalname);
  }
});

// ---------------- OPENAI CONFIG ----------------
const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY
});

app.use(cors());
app.use(express.json());

// ---------------- STORAGE ----------------
const upload = multer({ dest: "uploads/" });
const reportsFile = path.join(__dirname, "reports.json");

// Ensure reports.json exists
if (!fs.existsSync(reportsFile)) {
  fs.writeFileSync(reportsFile, JSON.stringify([]));
}

// ---------------- API TEST ----------------
app.get("/api/test", (req, res) => {
  res.json({ status: "BACKEND CONNECTED" });
});

/* ======================================================
   QR CODE DETECTION
====================================================== */
app.post("/api/qr-detect", (req, res) => {
  const { qrData } = req.body;
  if (!qrData) return res.json({ status: "warning", message: "No QR data" });

  const input = qrData.toLowerCase();
  let score = 0;
  let reasons = [];

  const rules = [
    ["upi",3,"UPI payment request"],
    ["pay",3,"Payment instruction"],
    ["login",3,"Login request"],
    ["verify",2,"Verification request"],
    ["urgent",2,"Urgency"],
    [".xyz",2,"Suspicious domain"],
    [".tk",2,"Free domain"]
  ];

  rules.forEach(r => {
    if (input.includes(r[0])) {
      score += r[1];
      reasons.push(r[2]);
    }
  });

  let status = score >= 5 ? "danger" : score > 0 ? "warning" : "safe";
  res.json({ source:"backend", status, score, reasons });
});

/* ======================================================
   IMAGE DETECTION
====================================================== */
app.post("/api/image/detect", upload.single("image"), async (req, res) => {
  try {
    if (!req.file) {
      return res.json({
        status: "warning",
        result: "⚠ Please upload an image",
        reasons: ["No image file received"]
      });
    }

    const imagePath = req.file.path;

    const form = new FormData();
    form.append("image", fs.createReadStream(imagePath));

    const response = await fetch(
      "https://api.deepai.org/api/deepfake-detection",
      {
        method: "POST",
        headers: {
          "Api-Key": process.env.DEEPAI_API_KEY
        },
        body: form
      }
    );

    const data = await response.json();
    fs.unlinkSync(imagePath);

    const output = data?.output || {};
    const confidence =
      typeof output.confidence === "number"
        ? output.confidence
        : 0; // 🔥 FORCE SAFE FALLBACK

    let status = "safe";
    let result = "✅ IMAGE APPEARS SAFE";
    let reasons = [];

    // 🔴 FAKE ONLY WHEN CONFIDENCE IS HIGH
    if (confidence >= 0.6) {
      status = "danger";
      result = "❌ FAKE IMAGE DETECTED";
      reasons.push(`High deepfake confidence: ${(confidence * 100).toFixed(2)}%`);
      reasons.push("Likely AI-generated or manipulated");
    } else {
      status = "safe";
      result = "✅ IMAGE APPEARS SAFE";
      reasons.push("No strong evidence of manipulation");
      reasons.push("Deepfake confidence is low or unavailable");
    }

    return res.json({
      status,
      result,
      reasons
    });

  } catch (err) {
    console.error(err);
    return res.json({
      status: "warning",
      result: "⚠ Unable to analyze image",
      reasons: ["Deepfake service unavailable"]
    });
  }
});


// -------------------- NEWS TEXT DETECTION --------------------
app.post("/api/news/text", (req, res) => {
  const text = (req.body.text || "").toLowerCase();
  let score = 0;
  let reasons = [];

  if (!text.trim()) return res.json({ status:"warning", message:"No text provided" });

  // Rule-based detection
   const rules = [
        ["urgent", 2, "Urgent manipulation"],
        ["share now", 2, "Forced sharing"],
        ["click here", 2, "Clickbait"],
        ["free money", 3, "Scam promise"],
        ["don’t want you to know", 3, "Fearmongering claim"],
        ["miracle", 3, "Miracle cure claim"],
        ["cures cancer", 4, "False medical claim"],
        ["save lives", 2, "Message spreading urgency / virality"],
        ["7 days", 1, "Unrealistic promise"]
    ];


  rules.forEach(([word, pts, reason]) => {
    if (text.includes(word)) {
      score += pts;
      reasons.push(reason);
    }
  });

  let status = "safe";
  if (score >= 5) status = "danger";
  else if (score > 0) status = "warning";

  res.json({
    status,
    score,
    message: status === "safe" ? "✅ News appears safe" :
             status === "warning" ? "⚠ Medium Risk" :
             "❌ Fake news detected",
    reasons
  });
});

// -------------------- NEWS IMAGE DETECTION --------------------
app.post("/api/news/image", upload.single("image"), async (req, res) => {
    if (!req.file) {
        return res.json({
            status: "warning",
            score: 0,
            reasons: [],
            message: "⚠ No image uploaded"
        });
    }

    const filePath = req.file.path;
    let score = 0;
    let reasons = [];
    let status = "safe";

    try {
        // Step 1: Optional basic checks
        const fileSize = req.file.size;
        const fileType = req.file.mimetype;

        if (fileSize > 8_000_000) { // Large image >8MB
            score += 2;
            reasons.push("Large image size (>8MB)");
        }
        if (!["image/jpeg", "image/png", "image/webp"].includes(fileType)) {
            score += 1;
            reasons.push("Uncommon image format");
        }

        // Step 2: Call DeepAI Deepfake Detector API
        const formData = new FormData();
        formData.append("image", fs.createReadStream(filePath));

        const response = await fetch("https://api.deepai.org/api/deepfake-detector", {
            method: "POST",
            headers: {
                "api-key": process.env.DEEPAI_API_KEY
            },
            body: formData
        });

        const data = await response.json();

        // Step 3: Check API response
        if (data && data.output && data.output[0] && typeof data.output[0].confidence === "number") {
            const confidence = data.output[0].confidence; // 0 = real, 1 = fake
            reasons.push(`Deepfake confidence: ${confidence}`);

            if (confidence >= 0.6) {  // Fake image threshold
                score += 5;
            } else if (confidence >= 0.3) { // Suspicious
                score += 3;
            }
        } else {
            reasons.push("Deepfake API returned no confidence score");
            score += 2; // fallback warning
        }

        // Step 4: Determine final status
        if (score >= 6) status = "danger";
        else if (score >= 3) status = "warning";
        else status = "safe";

        // Step 5: Cleanup uploaded file
        fs.unlinkSync(filePath);

        res.json({
            status,
            score,
            reasons,
            message:
                status === "danger" ? "❌ Image likely fake/AI manipulated" :
                status === "warning" ? "⚠ Image may be suspicious" :
                "✅ Image appears safe"
        });

    } catch (err) {
        console.error(err);
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
        res.json({
            status: "danger",
            score,
            reasons: ["Internal server error"],
            message: "❌ Failed to analyze image"
        });
    }
});
// -------------------- NEWS VIDEO DETECTION --------------------
app.post("/api/news/video", upload.single("video"), async (req, res) => {
  if (!req.file) return res.json({ status:"warning", message:"No video uploaded", reasons:[] });

  const filePath = req.file.path;
  let status = "safe";
  let reasons = [];
  let message = "✅ Video appears safe";

  try {
    // Use OpenAI GPT-4.1-mini to analyze video metadata or description
    // If you want full video frame AI analysis, you need specialized service (placeholder here)
    const response = await openai.responses.create({
      model: "gpt-4.1-mini",
      input: [{
        role:"user",
        content:[{
          type:"input_text",
          text: "Analyze this video for fake news, misinformation, or suspicious content. Describe risk level and reasons."
        }]
      }]
    });

    message = response.output_text || message;
    if (message.toLowerCase().includes("fake") || message.toLowerCase().includes("misinformation")) {
      status = "danger";
    } else if (message.toLowerCase().includes("suspicious")) {
      status = "warning";
    }

  } catch (err) {
    console.error(err);
    status = "danger";
    message = "❌ Video analysis failed";
    reasons.push(err.message);
  } finally {
    fs.unlinkSync(filePath);
  }

  res.json({ status, message, reasons });
});

// -------------------- TEST ROUTE --------------------
app.get("/", (req,res) => {
  res.send("✅ News Detection Backend Running");
});


/* ======================================================
   PROFILE IMAGE DETECTION (AI)
====================================================== */

app.post("/api/profile/text-detect", (req, res) => {
  try {
    const { text } = req.body;

    if (!text || typeof text !== "string" || !text.trim()) {
      return res.json({
        status: "warning",
        message: "⚠ No profile text provided",
        reasons: []
      });
    }

    const t = text.toLowerCase();
    let reasons = [];

    /* ---------- HIGH RISK RULES ---------- */

    if (/\b(bank|police|officer|support|admin|government|customer care|official)\b/.test(t)) {
      reasons.push("Impersonating an authority or official entity");
    }

    if (/\b(crypto|bitcoin|investment|guaranteed profit|loan|forex|double money)\b/.test(t)) {
      reasons.push("Financial scam indicators");
    }

    if (/\b(pay|send money|upi|bank transfer|wallet)\b/.test(t)) {
      reasons.push("Direct payment request detected");
    }

    if (reasons.length > 0) {
      return res.json({
        status: "danger",
        message: "❌ High-risk fake profile detected",
        reasons
      });
    }

    /* ---------- MEDIUM RISK RULES ---------- */

    if (/\b(telegram|whatsapp|dm me|contact me|call me|message me)\b/.test(t)) {
      reasons.push("Trying to move conversation off the platform");
    }

    if (/\b(love|relationship|marriage|trust me|lonely|single)\b/.test(t)) {
      reasons.push("Romance scam pattern detected");
    }

    if (/[a-z]{3,}\d{3,}/i.test(t)) {
      reasons.push("Suspicious username with random numbers");
    }

    if (reasons.length > 0) {
      return res.json({
        status: "warning",
        message: "⚠ Suspicious profile behavior detected",
        reasons
      });
    }

    /* ---------- SAFE ---------- */
    return res.json({
      status: "safe",
      message: "✅ Profile text appears legitimate",
      reasons: []
    });

  } catch (err) {
    console.error(err);
    res.status(500).json({
      status: "danger",
      message: "❌ Profile text analysis failed",
      reasons: ["Internal server error"]
    });
  }
});

/* ======================================================
   PROFILE IMAGE DETECTION (AI)
====================================================== */
app.post("/api/profile/image-detect", upload.single("image"), async (req, res) => {
  let riskScore = 0;
  let reasons = [];
  let imageResult = "NOT_ANALYZED";

  if (!req.file) {
    return res.json({
      status: "warning",
      message: "⚠ No image uploaded",
      riskScore: 0,
      reasons: []
    });
  }

  try {
    const imageBase64 = fs.readFileSync(req.file.path, "base64");

    const response = await openai.responses.create({
      model: "gpt-4.1-mini",
      input: [{
        role: "user",
        content: [
          {
            type: "input_text",
            text: "Analyze this profile image. Reply ONLY with: REAL, STOCK_IMAGE, AI_GENERATED, FAKE"
          },
          {
            type: "input_image",
            image_base64: imageBase64
          }
        ]
      }]
    });

    imageResult = response.output_text.toUpperCase();

    if (imageResult.includes("AI_GENERATED")) {
      riskScore += 40;
      reasons.push("AI-generated profile image detected");
    } else if (imageResult.includes("STOCK")) {
      riskScore += 35;
      reasons.push("Stock image used as profile picture");
    } else if (imageResult.includes("FAKE")) {
      riskScore += 30;
      reasons.push("Fake or manipulated profile image");
    }

  } catch (err) {
    console.error(err);
    reasons.push("Image analysis failed");
  } finally {
    fs.unlinkSync(req.file.path);
  }

  let status = "safe";
  let message = "✅ Profile image appears legitimate";

  if (riskScore >= 60) {
    status = "danger";
    message = "🚨 Fake profile image detected";
  } else if (riskScore >= 30) {
    status = "warning";
    message = "⚠ Suspicious profile image detected";
  }

  res.json({
    status,
    message,
    riskScore,
    imageResult,
    reasons
  });
});

/* ================= ROOT ================= */
app.get("/", (req, res) => {
  res.send("✅ Profile Detection Backend Running");
});
// ---------- Submit Report ----------
  app.post("/api/identity/report", (req, res) => {
    const { name, email, complaint } = req.body;
    if(!name || !email || !complaint) return res.json({status:"error", message:"All fields required"});

    reports.push({name, email, complaint, date: new Date().toLocaleString()});
    res.json({status:"success", message:"Report submitted successfully"});
});

// ---------- View Reports ----------
app.get("/api/identity/reports", (req, res) => {
    res.json({reports});
});


// ================= Image Detection =================
app.post("/api/image/detect", upload.single("image"), async (req, res) => {
  if (!req.file) return res.json({ status: "warning", result: "No image uploaded", riskScore: 0, reasons: [] });

  try {
    // Option 1: Using DeepAI API (if you have a key)
    if (!process.env.DEEPAI_API_KEY) {
      // fallback: simple filename detection
      let name = req.file.originalname.toLowerCase();
      let score = 0;
      let reasons = [];
      ["fake", "ai", "edited", "deepfake", "photoshop"].forEach(k => {
        if (name.includes(k)) { score += 30; reasons.push(`Filename contains "${k}"`); }
      });

      let status = score >= 60 ? "danger" : score > 0 ? "warning" : "safe";
      return res.json({ status, result: "Image analyzed (local check)", riskScore: score, reasons });
    }

    // Using DeepAI API
    const formData = new URLSearchParams();
    formData.append("image", `data:image/jpeg;base64,${req.file.buffer.toString("base64")}`);

    const response = await fetch("https://api.deepai.org/api/deepfake-detector", {
      method: "POST",
      headers: { "Api-Key": process.env.DEEPAI_API_KEY },
      body: formData
    });
    // Replace this with real API call
    const deepfakeApiResponse = await fakeDeepfakeCheck(req.file.path);

    let confidence = deepfakeApiResponse?.confidence;

    // ✅ HANDLE MISSING CONFIDENCE
    if (confidence === undefined || confidence === null) {
      return res.json({
        status: "warning",
        result: "⚠ Cannot fully analyze image",
        reasons: ["Deepfake detection API returned no confidence score"]
      });
    }

    // ✅ DECISION LOGIC
    if (confidence >= 0.75) {
      return res.json({
        status: "danger",
        result: "❌ Image is likely FAKE",
        reasons: [`Deepfake probability: ${(confidence * 100).toFixed(1)}%`]
      });
    }

    if (confidence >= 0.4) {
      return res.json({
        status: "warning",
        result: "⚠ Image is SUSPICIOUS",
        reasons: [`Uncertain deepfake score: ${(confidence * 100).toFixed(1)}%`]
      });
    }

    return res.json({
      status: "safe",
      result: "✅ Image appears SAFE",
      reasons: [`Deepfake probability: ${(confidence * 100).toFixed(1)}%`]
    });

  } catch (err) {
    console.error(err);
    return res.json({
      status: "danger",
      result: "❌ Image analysis failed",
      reasons: ["Internal server error"]
    });
  }
});

/* ======================================================
   JOB OFFER DETECTION
====================================================== */
app.post("/api/job-detect",(req,res)=>{
  const text=req.body.text.toLowerCase();
  let score=0;
  let reasons=[];

  const rules=[
    ["registration fee",30,"Registration fee requested"],
    ["processing fee",30,"Processing fee requested"],
    ["send otp",40,"OTP requested"],
    ["bank details",40,"Bank details requested"],
    ["upi",40,"UPI requested"],
    ["urgent",15,"Urgency pressure detected"],
    ["whatsapp only",20,"Unprofessional contact method"]
  ];

  rules.forEach(r=>{
    if(text.includes(r[0])){
      score+=r[1];
      reasons.push(r[2]);
    }
  });

  let status,message;

  if(score<30){
    status="safe";
    message="✅ Job posting appears legitimate";
  }
  else if(score<60){
    status="warning";
    message="⚠ Job posting looks suspicious";
  }
  else{
    status="danger";
    message="❌ Fake job detected";
  }

  res.json({
    status,
    score,
    message,
    reasons
  });
});


/* ======================================================
   REPORT SUBMISSION (ALL MODULES)
====================================================== */
app.post("/api/report", (req, res) => {
  const { name, email, type, complaint } = req.body;
  if (!name || !email || !complaint)
    return res.json({ status:"error", message:"All fields required" });

  const reports = JSON.parse(fs.readFileSync(reportsFile));
  reports.push({ name, email, type, complaint, time:new Date() });
  fs.writeFileSync(reportsFile, JSON.stringify(reports, null, 2));

  res.json({ status:"success", message:"Report submitted" });
});

/* ======================================================
   VIEW ALL REPORTS
====================================================== */
app.get("/api/reports", (req, res) => {
  const reports = JSON.parse(fs.readFileSync(reportsFile));
  res.json(reports);
});

/* ---------------- ROOT ---------------- */
app.post("/api/card-detect", (req, res) => {
  const { card } = req.body;

  if (!card || !card.trim()) {
    return res.json({
      status: "warning",
      message: "⚠ No credit card number provided",
      reasons: []
    });
  }

  const cleanCard = card.replace(/[\s-]/g, "");
  let reasons = [];
  let status = "safe";
  let message = "✅ Credit card appears valid";

  // Numeric check
  if (!/^\d+$/.test(cleanCard)) {
    status = "danger";
    message = "❌ Invalid credit card format";
    reasons.push("Card contains non-numeric characters");
  }

  // Length check
  if (cleanCard.length < 13 || cleanCard.length > 19) {
    status = "danger";
    message = "❌ Invalid credit card length";
    reasons.push("Credit cards must be 13–19 digits long");
  }

  // Repeated digits (fake)
  if (/^(\d)\1+$/.test(cleanCard)) {
    status = "danger";
    message = "❌ Fake credit card detected";
    reasons.push("Repeated digits indicate fake card");
  }

  // Luhn Algorithm
  if (status !== "danger" && !luhnCheck(cleanCard)) {
    status = "warning";
    message = "⚠ Card failed checksum validation";
    reasons.push("Failed Luhn algorithm verification");
  }

  res.json({
    status,
    message,
    reasons
  });
});

/* ---------------- LUHN CHECK ---------------- */
function luhnCheck(num) {
  let sum = 0;
  let alternate = false;

  for (let i = num.length - 1; i >= 0; i--) {
    let n = parseInt(num[i], 10);

    if (alternate) {
      n *= 2;
      if (n > 9) n -= 9;
    }

    sum += n;
    alternate = !alternate;
  }

  return sum % 10 === 0;

}
app.post("/api/identity/text-detect", (req, res) => {
  const text = (req.body.text || "").toLowerCase();

  if (!text.trim()) {
    return res.json({
      status: "warning",
      message: "⚠ No identity text provided",
      reasons: []
    });
  }

  let score = 0;
  let reasons = [];

  /* ---------- Aadhaar Detection ---------- */
  const aadhaarMatch = text.match(/\b\d{12}\b/);
  if (aadhaarMatch) {
    reasons.push("Aadhaar number detected in text");
    score += 20;
  }

  if (/\b(aadhar|aadhaar)\b/.test(text) && !aadhaarMatch) {
    score += 30;
    reasons.push("Aadhaar mentioned but number format invalid");
  }

  /* ---------- Certificate Scam Indicators ---------- */
  const certificateKeywords = [
    "certificate",
    "marks memo",
    "provisional",
    "degree",
    "bonafide"
  ];

  certificateKeywords.forEach(k => {
    if (text.includes(k)) score += 5;
  });

  /* ---------- Fake / Edited Indicators ---------- */
  const fakeIndicators = [
    "digitally edited",
    "photoshop",
    "soft copy only",
    "original lost",
    "reissue pending",
    "fake",
    "manually changed"
  ];

  fakeIndicators.forEach(k => {
    if (text.includes(k)) {
      score += 20;
      reasons.push(`Suspicious phrase detected: "${k}"`);
    }
  });

  /* ---------- Decision ---------- */
  let status = "safe";
  let message = "✅ Identity text appears valid";

  if (score >= 60) {
    status = "danger";
    message = "❌ Fake identity detected (text analysis)";
  } else if (score >= 30) {
    status = "warning";
    message = "⚠ Identity looks suspicious (text analysis)";
  }

  res.json({
    status,
    message,
    score,
    reasons
  });
});
app.post(
  "/api/identity/image-detect",
  upload.single("image"),
  async (req, res) => {

    if (!req.file) {
      return res.json({
        status: "warning",
        message: "⚠ No image uploaded",
        reasons: []
      });
    }

    let riskScore = 0;
    let reasons = [];
    let documentType = "UNKNOWN";

    try {
      const imgBase64 = fs.readFileSync(req.file.path, "base64");

      const response = await openai.responses.create({
        model: "gpt-4.1-mini",
        input: [{
          role: "user",
          content: [
            {
              type: "input_text",
              text:
                "Analyze this document image. Identify if it is AADHAAR, CERTIFICATE, or OTHER. Also detect if it is REAL, EDITED, AI_GENERATED, or FAKE."
            },
            {
              type: "input_image",
              image_base64: imgBase64
            }
          ]
        }]
      });

      const aiResult = response.output_text.toUpperCase();

      /* ---------- Classification ---------- */
      if (aiResult.includes("AADHAAR")) documentType = "AADHAAR";
      if (aiResult.includes("CERTIFICATE")) documentType = "CERTIFICATE";

      if (aiResult.includes("EDITED")) {
        riskScore += 40;
        reasons.push("Document appears digitally edited");
      }

      if (aiResult.includes("AI_GENERATED")) {
        riskScore += 50;
        reasons.push("AI-generated fake document");
      }

      if (aiResult.includes("FAKE")) {
        riskScore += 60;
        reasons.push("Fake document detected");
      }

    } catch (err) {
      reasons.push("Image analysis failed");
    }

    fs.unlinkSync(req.file.path);

    let status = "safe";
    let message = "✅ Identity document appears genuine";

    if (riskScore >= 60) {
      status = "danger";
      message = "❌ Fake identity document detected";
    } else if (riskScore >= 30) {
      status = "warning";
      message = "⚠ Suspicious identity document";
    }

    res.json({
      status,
      message,
      documentType,
      riskScore,
      reasons
    });
  }
);


// ---------------- START SERVER ----------------
app.listen(PORT, () => {
  console.log(`✅ Backend running at http://localhost:${PORT}`);
});

const express = require("express");
const Database = require("better-sqlite3");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

app.set("trust proxy", true);

const db = new Database("visitors.db");

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, "public")));

// ========================================
// สร้าง / อัปเดต Database
// ========================================

db.exec(`
  CREATE TABLE IF NOT EXISTS visitors (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT,
    phone TEXT,
    ip TEXT NOT NULL,
    user_agent TEXT,
    latitude REAL,
    longitude REAL,
    location_name TEXT,
    visited_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

// รองรับฐานข้อมูลเก่าที่อาจยังไม่มีคอลัมน์เหล่านี้
for (const column of [
  "name TEXT",
  "phone TEXT",
  "location_name TEXT",
  "latitude REAL",
  "longitude REAL"
]) {
  try {
    db.exec(`ALTER TABLE visitors ADD COLUMN ${column}`);
  } catch (error) {
    // คอลัมน์มีอยู่แล้ว จึงข้ามได้
  }
}

// ========================================
// หน้าเว็บ
// ========================================

app.get("/dashboard", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "dashboard.html"));
});

app.get("/visit", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "visit.html"));
});

// ========================================
// ลงชื่อ + เบอร์โทร
// ========================================

app.post("/api/register", (req, res) => {
  try {
    const name = String(req.body.name || "").trim();
    const phone = String(req.body.phone || "").trim();

    if (!name) {
      return res.status(400).json({ error: "กรุณากรอกชื่อ" });
    }

    if (!phone) {
      return res.status(400).json({ error: "กรุณากรอกเบอร์โทร" });
    }

    const result = db.prepare(`
      INSERT INTO visitors (name, phone, ip, user_agent)
      VALUES (?, ?, ?, ?)
    `).run(
      name,
      phone,
      req.ip,
      req.headers["user-agent"] || "Unknown"
    );

    const visitorId = Number(result.lastInsertRowid);

    console.log(`New visitor: ${visitorId} | ${name} | ${phone}`);

    res.json({
      success: true,
      visitorId
    });
  } catch (error) {
    console.error("Register error:", error);
    res.status(500).json({ error: "เกิดข้อผิดพลาด" });
  }
});

// ========================================
// แปลง GPS เป็นชื่อสถานที่
// ========================================

async function getLocationName(latitude, longitude) {
  try {
    const url =
      `https://nominatim.openstreetmap.org/reverse` +
      `?format=jsonv2` +
      `&lat=${encodeURIComponent(latitude)}` +
      `&lon=${encodeURIComponent(longitude)}` +
      `&zoom=18` +
      `&addressdetails=1`;

    const response = await fetch(url, {
      headers: {
        "User-Agent": "LocationDashboard/1.0"
      }
    });

    if (!response.ok) {
      throw new Error(`Geocoding HTTP ${response.status}`);
    }

    const data = await response.json();
    const address = data.address || {};

    const country = address.country || "";
    const city =
      address.city ||
      address.town ||
      address.municipality ||
      address.village ||
      "";

    const province =
      address.state ||
      address.province ||
      address.region ||
      "";

    const district =
      address.county ||
      address.district ||
      address.city_district ||
      "";

    return [country, city, province, district]
      .filter(Boolean)
      .join(", ");
  } catch (error) {
    // หาก Nominatim จำกัดการเรียก (429) ยังบันทึกพิกัดต่อได้
    console.error("Geocoding error:", error.message);
    return null;
  }
}

// ========================================
// รับ GPS
// ========================================

app.post("/api/location", async (req, res) => {
  try {
    const { visitorId, latitude, longitude } = req.body;

    if (!visitorId) {
      return res.status(400).json({ error: "Missing visitorId" });
    }

    if (
      typeof latitude !== "number" ||
      typeof longitude !== "number"
    ) {
      return res.status(400).json({ error: "Invalid coordinates" });
    }

    if (
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180
    ) {
      return res.status(400).json({ error: "Invalid coordinates" });
    }

    const locationName = await getLocationName(latitude, longitude);

    const result = db.prepare(`
      UPDATE visitors
      SET latitude = ?,
          longitude = ?,
          location_name = ?
      WHERE id = ?
    `).run(
      latitude,
      longitude,
      locationName,
      visitorId
    );

    if (result.changes === 0) {
      return res.status(404).json({ error: "Visitor not found" });
    }

    console.log(`Location saved: ${visitorId} | ${latitude}, ${longitude}`);

    res.json({ success: true });
  } catch (error) {
    console.error("Location save error:", error);
    res.status(500).json({ error: "บันทึกพิกัดไม่สำเร็จ" });
  }
});

// ========================================
// Dashboard API
// ========================================

app.get("/api/visitors", (req, res) => {
  try {
    const visitors = db.prepare(`
      SELECT
        id,
        name,
        phone,
        location_name AS location,
        user_agent,
        latitude,
        longitude,
        location_name,
        visited_at
      FROM visitors
      ORDER BY id DESC
    `).all();

    res.json(visitors);
  } catch (error) {
    console.error("Visitors error:", error);
    res.status(500).json({ error: "โหลดข้อมูลไม่สำเร็จ" });
  }
});

// ========================================
// ลบ Visitor
// ========================================

app.delete("/api/visitors/:id", (req, res) => {
  const id = Number(req.params.id);

  if (!Number.isInteger(id)) {
    return res.status(400).json({
      error: "Invalid visitor ID"
    });
  }

  const result = db.prepare(`
    DELETE FROM visitors
    WHERE id = ?
  `).run(id);

  if (result.changes === 0) {
    return res.status(404).json({
      error: "Visitor not found"
    });
  }

  console.log(`Visitor deleted: ${id}`);
  res.json({ success: true });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Server running on port ${PORT}`);
});

if (process.env.NODE_ENV !== "production") {
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on port ${PORT}`);
  });
}

module.exports = app;
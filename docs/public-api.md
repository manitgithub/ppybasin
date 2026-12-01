# API ข้อมูลสถานีตรวจวัด

API สำหรับให้หน่วยงานภายนอกดึงข้อมูลสถานีตรวจวัดในลุ่มน้ำป่าพะยอม

- อ่านอย่างเดียว ไม่ต้องใช้ API key
- เรียกจากเว็บไซต์อื่นได้ (CORS)
- ตอบเป็น JSON เวลาเป็น UTC (ISO 8601)
- ข้อมูลเป็นค่าดิบจากอุปกรณ์ ยังไม่ผ่านการตรวจสอบคุณภาพ

## 1. รายการสถานีและค่าล่าสุด

```
GET /api/public/stations
```

```json
{
  "ok": true,
  "generated_at": "2026-12-01T03:00:00.000Z",
  "stations": [
    {
      "id": "TSL11",
      "name": "TSL11",
      "location_name": "คลองป่าพะยอม, อ.ป่าพะยอม, จ.พัทลุง",
      "latitude": 7.83329,
      "longitude": 99.9109,
      "status": "active",
      "latest_reading": {
        "recorded_at": "2026-11-14T02:00:00.000Z",
        "temperature": 27.4,
        "humidity": 88,
        "wind_speed": 1.2,
        "wind_direction": "NE",
        "rainfall": 12.5,
        "water_level": 1.42,
        "battery_voltage": 12.6
      }
    }
  ]
}
```

`latest_reading` เป็น `null` ถ้าสถานียังไม่เคยส่งข้อมูล

## 2. ข้อมูลย้อนหลังของสถานี

```
GET /api/public/stations/{id}/readings?from=...&to=...&limit=...
```

| พารามิเตอร์ | ค่าเริ่มต้น | คำอธิบาย |
| --- | --- | --- |
| `from` | 24 ชม. ก่อน `to` | เริ่มต้น (ISO 8601) |
| `to` | เวลาปัจจุบัน | สิ้นสุด (ISO 8601) |
| `limit` | 200 | จำนวนรายการ สูงสุด 1000 |

เรียงจากเก่าไปใหม่ ถ้าได้ครบ `limit` ให้เรียกต่อโดยตั้ง `from` เป็นเวลาของรายการสุดท้าย + 1 วินาที

```bash
curl "https://<โดเมน>/api/public/stations/TSL11/readings?from=2026-11-01T00:00:00Z&to=2026-11-02T00:00:00Z"
```

```json
{
  "ok": true,
  "station_id": "TSL11",
  "from": "2026-11-01T00:00:00.000Z",
  "to": "2026-11-02T00:00:00.000Z",
  "count": 1,
  "readings": [
    { "recorded_at": "2026-11-01T01:00:00.000Z", "temperature": 27.4, "humidity": 88, "wind_speed": 1.2,
      "wind_direction": "NE", "rainfall": 12.5, "water_level": 1.42, "battery_voltage": 12.6 }
  ]
}
```

## หน่วย

| field | หน่วย |
| --- | --- |
| `temperature` | °C |
| `humidity` | % |
| `wind_speed` | m/s |
| `rainfall` | mm |
| `water_level` | m |
| `battery_voltage` | V |

ค่าที่สถานีไม่ได้วัดจะเป็น `null`

## ข้อผิดพลาด

ตอบ `{"ok": false, "error": "ข้อความ"}`

- `400` พารามิเตอร์ไม่ถูกต้อง
- `404` ไม่พบสถานี
- `500` / `503` ระบบมีปัญหาหรือยังไม่พร้อม

คำตอบแคช 60 วินาที แนะนำให้ดึงไม่ถี่กว่าทุก 1 นาที

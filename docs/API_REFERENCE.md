# API Contract v1 – Senic POS

เอกสารนี้เป็นข้อตกลงระหว่าง frontend (React, `frontend/`) กับ backend (.NET, `backend/`)
Backend ทำตาม contract นี้ครบแล้ว และมี integration test กำกับใน `backend/SenicPosSaaS.Tests/Api/`

- ✅ ใช้ได้แล้ว
- ⏳ ยังไม่ได้ทำ

## 1. ข้อตกลงร่วม

| เรื่อง           | ข้อตกลง                                                                                                            | สถานะ backend |
| -------------- | ----------------------------------------------------------------------------------------------------------------- | ------------- |
| Base path      | ทุก endpoint อยู่ใต้ `/api`                                                                                           | ✅            |
| รูปแบบข้อมูล      | JSON, ชื่อ field เป็น camelCase                                                                                      | ✅            |
| Enum           | ส่งเป็น string เช่น `"Cash"`, `"Completed"`                                                                          | ✅            |
| วันที่            | ISO 8601 UTC เช่น `2026-11-27T08:30:00Z`                                                                           | ✅            |
| Tenant         | หลัง login อ่านจาก claim `tenantId` ใน JWT เท่านั้น ไม่รับจาก URL หรือ body                                                         | ✅            |
| Authentication | `Authorization: Bearer <accessToken>` ทุก endpoint ยกเว้น `/api/auth/login`, `/api/auth/refresh`, `/api/auth/logout`, `/api/auth/owner-recovery/*`, `/api/auth/support-session`, `/api/images/*`, `/health`, `/health/ready` (integration API ใน §7 ใช้ key แยก)         | ✅            |
| Error          | RFC 7807 `ProblemDetails` (`title`, `status`, `detail`, `errors`) พร้อม `code` และ `params` (ดูหัวข้อ "รหัสของ error") | ✅            |
| CORS           | อนุญาตเฉพาะ origin ของ frontend และ `AllowCredentials`                                                             | ✅            |

Status code ที่ frontend จัดการ: `400` (validation, แสดงใต้ field จาก `errors`), `401` (ลอง refresh 1 ครั้ง
ถ้าไม่ผ่านให้กลับหน้า login), `403` (ไม่มีสิทธิ์), `404`, `409` (เช่น stock ไม่พอ, SKU ซ้ำ),
`429` (login ถี่หรือผิดหลายครั้งเกินไป มี header `Retry-After` เป็นวินาที)

### รหัสของ error ✅

Error ที่ผู้ใช้ต้องอ่านมี `code` ซึ่งเป็นชื่อคงที่ของ error และ `params` ซึ่งเป็นค่าที่ประโยคต้องใช้ ส่วน `detail` ยังเป็นประโยคภาษาอังกฤษเหมือนเดิม

```jsonc
// 409 จาก POST /api/orders
{
  "title": "Conflict",
  "status": 409,
  "detail": "Insufficient stock for น้ำดื่ม (3 left)",
  "code": "insufficient_stock",
  "params": { "name": "น้ำดื่ม", "available": 3 },
}
```

- รายการรหัสทั้งหมดอยู่ที่ `backend/SenicPosSaaS.Application/Common/ErrorCodes.cs` พร้อมชื่อของ `params` ของแต่ละรหัส
- Frontend แปลรหัสเป็นประโยคตามภาษาของผู้ใช้จากหัวข้อ `errors` ใน `frontend/src/i18n/locales/th.json` และ `en.json`
- รหัสเป็นสัญญา ห้ามเปลี่ยนชื่อหรือนำกลับมาใช้กับความหมายอื่น รหัสใหม่ต้องมีประโยคในทุกภาษา (test `error-codes.test.ts` ของ frontend อ่านไฟล์ของ backend แล้วล้มเมื่อขาด)
- เมื่อไม่มี `code` หรือเป็นรหัสที่ frontend ไม่รู้จัก ผู้ใช้ภาษาไทยเห็นข้อความทั่วไปของหน้าจอนั้น ส่วนผู้ใช้ภาษาอังกฤษเห็น `detail`
- ยังไม่มีรหัส: error ของการตรวจรูปแบบข้อมูล (`400` ที่มี `errors` รายช่อง) ซึ่งหน้าจอตรวจเองก่อนส่ง และ `401`, `403` ที่หน้าจอจัดการจาก status

### การแบ่งหน้า (paging) ✅

ใช้กับ `GET /api/inventory`, `GET /api/customers` และ `GET /api/orders` ร่วมกับตัวกรองเดิมของแต่ละ endpoint
และกับ `GET /api/inventory/low-stock`, `GET /api/users` และ `GET /api/customers/{id}/loyalty` (ส่งได้เฉพาะ `page` และ `pageSize` ลำดับคงที่ตามที่ระบุในแต่ละ endpoint ไม่มี `sort`)

| Query      | ความหมาย                                                                   |
| ---------- | -------------------------------------------------------------------------- |
| `page`     | เริ่มที่ 1 **การส่ง `page` คือการขอคำตอบแบบแบ่งหน้า** ค่าที่น้อยกว่า 1 ถูกปรับเป็น 1       |
| `pageSize` | ค่าเริ่มต้น 20 สูงสุด 200 ค่าที่เกินช่วงถูกปรับให้อยู่ในช่วง                                |
| `sort`     | ชื่อ field นำหน้าด้วย `-` เพื่อเรียงจากมากไปน้อย เช่น `-price` field ที่ไม่รู้จักได้ `400` |

| Endpoint         | `sort` ที่ใช้ได้                                                | ค่าเริ่มต้น      |
| ---------------- | ----------------------------------------------------------- | ------------ |
| `/api/inventory` | `name`, `sku`, `category`, `price`, `quantity`, `createdAt` | `name`       |
| `/api/customers` | `name`, `loyaltyPoints`, `createdAt`                        | `name`       |
| `/api/orders`    | `createdAt`, `netAmount`, `orderNumber`                     | `-createdAt` |

```jsonc
// GET /api/inventory?search=น้ำ&page=2&pageSize=10&sort=-price
{ "items": [ /* InventoryItem */ ], "total": 57, "page": 2, "pageSize": 10 }

// GET /api/orders?... เพิ่มยอดของบิลที่สำเร็จ "ทุกใบที่ตรงกับตัวกรอง" ไม่ใช่เฉพาะหน้านี้
{ "items": [ /* Order */ ], "total": 132, "page": 1, "pageSize": 10,
  "completedCount": 128, "completedTotal": 45210.5 }
```

หน้าที่เกินจำนวนจริงได้ `items` ว่างและ `total` ที่ถูกต้อง ลำดับใช้ `id` ตัดสินเมื่อค่าที่เรียงเท่ากัน แถวหนึ่งจึงไม่ปรากฏสองหน้าหรือหายไป

**ถ้าไม่ส่ง `page`** ทุก endpoint ข้างต้นยังตอบเป็น array ของทุกรายการเหมือนเดิม เก็บไว้ให้แอปรุ่นก่อนที่ยังค้างอยู่ในเบราว์เซอร์ของผู้ใช้ทำงานต่อได้
รูปแบบนี้ไม่จำกัดจำนวนรายการและจะถูกถอดออกในรุ่นถัดไป โค้ดใหม่ต้องส่ง `page` เสมอ (frontend ปัจจุบันไม่ใช้รูปแบบเดิมแล้ว ยกเว้นหน้าผู้ใช้ที่ยังอ่าน `/api/users` ทั้งหมด)

## 2. Authentication

Role ที่ใช้: `Admin`, `Owner`, `Cashier`, `Viewer`

| Method | Path                        | คำอธิบาย                |
| ------ | --------------------------- | ---------------------- |
| POST   | `/api/auth/login`           | เข้าสู่ระบบ               |
| POST   | `/api/auth/refresh`         | ขอ access token ใหม่    |
| POST   | `/api/auth/logout`          | ยกเลิก refresh token    |
| GET    | `/api/auth/me`              | ข้อมูลผู้ใช้ปัจจุบัน           |
| POST   | `/api/auth/change-password` | ผู้ใช้เปลี่ยนรหัสผ่านของตัวเอง |
| POST   | `/api/auth/owner-recovery/check` | ดูว่าลิงก์กู้บัญชีเป็นของใคร (ไม่ต้อง login) |
| POST   | `/api/auth/owner-recovery/complete` | ตั้งรหัสผ่านใหม่ด้วยลิงก์กู้บัญชี (ไม่ต้อง login) |
| POST   | `/api/auth/support-session` | เริ่มการเข้าดูร้านของทีมงานผู้ให้บริการด้วยลิงก์ (ไม่ต้อง login) ดูหัวข้อ "ทีมงานผู้ให้บริการเข้าดูร้าน" |

```jsonc
// POST /api/auth/login  request
// tenantId เป็นรหัสร้าน (shop code) หรือ tenant id ก็ได้
{ "tenantId": "K7RM-4WXC", "email": "cashier@shop.com", "password": "..." }

// 200 response (ใช้รูปแบบเดียวกันกับ /refresh)
{
  "accessToken": "jwt",
  "expiresAt": "2026-11-27T08:45:00Z",
  "user": { "id": "guid", "email": "...", "name": "...", "tenantId": "guid", "role": "Cashier" }
}
```

- Access token อายุ 15 นาที มี claim `sub`, `tenantId`, `role` frontend เก็บไว้ใน memory เท่านั้น
- Refresh token อายุ 7 วัน ส่งเป็น cookie `HttpOnly; Secure; SameSite=Strict; Path=/api/auth`
  และหมุน (rotate) ทุกครั้งที่เรียก `/refresh` frontend ไม่เห็นค่า token นี้
- Token ที่หมดอายุหรือถูกยกเลิกเกิน 7 วันถูกลบโดยงานเบื้องหลังวันละครั้ง

### รหัสร้าน (shop code) ✅

- ทุกร้านมีรหัสร้านสุ่ม 8 ตัว แสดงเป็น `K7RM-4WXC` จากตัวอักษรที่ไม่สับสนกัน (`234679CDFGHJKMNPQRTVWXY`) สุ่มด้วยตัวสร้างเลขสุ่มที่ปลอดภัย
  จึงใช้เดารหัสของร้านอื่นหรือนับจำนวนร้านไม่ได้ รหัสไม่ใช่ความลับ (login ยังต้องมีอีเมลและรหัสผ่าน) และไม่เปลี่ยนหลังสร้าง
- ช่อง `tenantId` ของ `/login` รับทั้งรหัสร้านและ tenant id เดิม ตัวพิมพ์เล็กใหญ่ ช่องว่าง และขีดไม่มีผล client เดิมที่ส่ง tenant id ใช้ได้ต่อโดยไม่ต้องแก้
  ค่าที่ไม่ใช่ทั้งสองแบบได้ `401` `sign_in_failed` (เดิมได้ `400`) ค่าว่างหรือยาวเกิน 100 ตัวอักษรได้ `400`
- `/login` ไม่สนใจ access token ที่ส่งมาด้วย เบราว์เซอร์ที่ login ร้านหนึ่งอยู่จึง login อีกร้านได้ ส่วน `/refresh` ทำงานเหมือนเดิม
- ผู้จัดการร้านดูและคัดลอกรหัสได้ที่หน้าตั้งค่าร้าน (`GET /api/shop-settings/login-code`, §4) หน้า login จำค่าที่ใช้สำเร็จล่าสุดไว้บนเครื่อง รวมถึง tenant id ที่เครื่องเคยจำไว้
- **ร้านที่มีอยู่แล้ว** ได้รหัสจาก migration `AddLoginCodesAndOwnerRecoveries` **ร้านใหม่**ได้รหัสตอนสร้าง (integration API, bootstrap และ seed) ถ้าสุ่มได้รหัสที่มีร้านใช้แล้วจะสุ่มใหม่
  คอลัมน์เป็น null ได้เพื่อให้ rollback ไปรุ่นก่อนได้ ร้านที่รุ่นก่อนสร้างไว้ได้รหัสเมื่อ API รุ่นนี้ start (เมื่อ migrate ตอน start หรือตั้ง bootstrap) หรือเมื่อ platform ส่งร้านนั้นมาอีกครั้ง
  ระหว่างนั้น หรือถ้าร้านไม่อยู่ในตาราง `Tenants` ให้ใช้ tenant id
- **เมื่อ rollback ไปรุ่นก่อนมีรหัสร้าน:** รุ่นนั้นรับเฉพาะ tenant id ตอน login รหัสร้านที่เครื่องจำไว้จึงใช้ login ไม่ได้
  ผู้ใช้ต้องพิมพ์ tenant id แทน (ค่า `BOOTSTRAP_TENANT_ID` หรือ tenant id ที่ platform บันทึกไว้) session ที่เปิดอยู่ใช้งานและ refresh ได้ต่อ
  และรหัสร้านเดิมกลับมาใช้ได้เมื่อ deploy รุ่นนี้อีกครั้ง

### การป้องกันการเดารหัสผ่าน ✅

- **ล็อกบัญชีชั่วคราว:** ใส่รหัสผ่านผิด 5 ครั้งติดกัน บัญชีนั้น (ร้าน + อีเมล) ถูกล็อก 15 นาที ระหว่างนั้น
  `/login` ตอบ `429` พร้อม `Retry-After` แม้รหัสผ่านจะถูก การ login สำเร็จหรือการกู้บัญชีสำเร็จล้างตัวนับ
  ร้านนับจาก tenant id ที่ค้นได้ การสลับระหว่างรหัสร้านกับ tenant id จึงไม่เพิ่มจำนวนครั้งที่ลองได้ รหัสร้านที่ไม่มีอยู่ก็ถูกล็อกแบบเดียวกัน
- **ไม่บอกว่าอะไรมีอยู่จริง:** ร้าน อีเมล หรือรหัสผ่านที่ผิดได้คำตอบเดียวกัน และ server ทำงานเท่ากันทุกกรณี (ค้นผู้ใช้และตรวจรหัสผ่านหนึ่งครั้งเสมอ)
  เวลาที่ใช้ตอบจึงไม่บอกว่ารหัสร้าน ร้าน หรืออีเมลใดมีอยู่
- **จำกัดความถี่ต่อ IP:** `/login`, `/refresh` และ `/change-password` รับได้ 60 ครั้งต่อนาทีต่อ IP เกินแล้วตอบ `429`
- ค่าทั้งหมดตั้งได้ที่ section `LoginProtection` (`MaxFailedAttempts`, `LockoutMinutes`, `RequestsPerMinutePerIp`)
- `/api/auth/owner-recovery/*` มีตัวนับของตัวเอง ดูหัวข้อ "กู้บัญชีเจ้าของร้าน"
- ตัวนับอยู่ใน memory ของ API: หายเมื่อ restart และไม่แชร์ข้าม instance (ปัจจุบันรัน instance เดียว)
- หลัง reverse proxy API อ่าน IP จริงจาก `X-Forwarded-For` เฉพาะที่มาจากเครือข่ายที่ไว้ใจ
  (`ForwardedHeaders:TrustedNetworks`, `ForwardedHeaders:ForwardLimit`) ถ้าตั้งจำนวน proxy ผิด ทุกคนจะถูกนับเป็น IP เดียวกัน
  เมื่อตั้ง `TrustedNetworks` แล้ว รายการนั้นคือทั้งหมดที่เชื่อ (ไม่รวม loopback ของค่าเริ่มต้น) stack ของ production
  เชื่อเฉพาะ network ของ stack เอง (`STACK_SUBNET`) ไม่ใช่ `senic-internal` ที่ stack อื่นอยู่ด้วย

### เปลี่ยนรหัสผ่านของตัวเอง ✅

```jsonc
// POST /api/auth/change-password  (ทุก role)  → 204
{ "currentPassword": "...", "newPassword": "อย่างน้อย 8 ตัวอักษร ไม่เกิน 128" }
```

- รหัสผ่านปัจจุบันผิดได้ `400` พร้อม `errors.CurrentPassword` (ไม่ใช่ `401` เพราะ session ยังใช้ได้)
- สำเร็จแล้วอุปกรณ์อื่นของบัญชีนี้ถูกออกจากระบบ อุปกรณ์ที่สั่งเปลี่ยนยังใช้ต่อได้

### กู้บัญชีเจ้าของร้าน ✅

สำหรับเจ้าของร้านที่ลืมรหัสผ่านและไม่มีผู้จัดการคนอื่นในร้าน reset ให้ได้ ผู้ใช้ขอลิงก์จาก POS เองไม่ได้ และ POS ไม่ส่งอีเมล
ผู้ให้บริการยืนยันตัวเจ้าของร้าน แล้ว platform ขอลิงก์ผ่าน integration API (§7) และเป็นผู้ส่งลิงก์ให้เจ้าของร้าน

```jsonc
// POST /api/auth/owner-recovery/check   → 200 ไม่เปลี่ยนอะไร
{ "token": "..." }
{ "shopName": "...", "name": "...", "email": "...", "expiresAt": "..." }

// POST /api/auth/owner-recovery/complete   → 200 ไม่ได้ login ให้ คืนค่าที่ต้องใช้ login
{ "token": "...", "newPassword": "อย่างน้อย 8 ตัวอักษร ไม่เกิน 128" }
{ "shopCode": "K7RM-4WXC", "email": "..." } // shopCode เป็น tenant id ถ้าร้านยังไม่มีรหัส
```

- ลิงก์คือ `<PublicUrl>/auth/recovery#token=...` token อยู่ใน fragment ซึ่งเบราว์เซอร์ไม่ส่งไปที่ server ใด จึงไม่อยู่ใน log ของ proxy
  หน้าเว็บลบ token ออกจากแถบที่อยู่และประวัติทันทีที่เปิด แล้วส่งใน body เท่านั้น API ไม่เขียน token ลง log และตอบพร้อม `Cache-Control: no-store`
- ฐานข้อมูลเก็บเฉพาะ SHA-256 ของ token (256 bit) ลิงก์ใช้ได้ครั้งเดียว อายุ 30 นาที ลิงก์ใหม่ของเจ้าของคนเดิมยกเลิกลิงก์เก่าที่ยังไม่ได้ใช้
- ลิงก์ที่ใช้ไม่ได้ไม่ว่าเพราะเหตุใด (ไม่มีจริง หมดอายุ ใช้แล้ว ถูกแทนที่ หรือบัญชีไม่ใช่ Owner ที่ใช้งานอยู่แล้ว) ได้ `400` `recovery_link_invalid` เหมือนกัน
  รหัสผ่านที่ไม่ผ่านกติกาได้ `400` พร้อม `errors` และไม่ทำให้ลิงก์ถูกใช้ไป
- การตั้งรหัสผ่าน การใช้ token และการยกเลิก refresh token ทั้งหมดของเจ้าของคนนั้นอยู่ใน transaction เดียวภายใต้ lock ของฐานข้อมูล
  การ login และ refresh ใช้ lock เดียวกันตอนออก session การ login ด้วยรหัสเดิมหรือ refresh ที่ค้างอยู่จึงไม่เหลือ session ไว้หลังกู้บัญชี แล้วปลดล็อกบัญชีที่ใส่รหัสผ่านผิดหลายครั้ง
- **Access token ที่ออกไปแล้วยังใช้ได้จนหมดอายุ ไม่เกิน 15 นาที** (`Jwt:AccessTokenMinutes`) เหมือนการ reset รหัสผ่านแบบอื่น
  การเชื่อมต่อ SignalR ที่เปิดอยู่รับแจ้งเตือนได้ต่อจนกว่าจะหลุด และเชื่อมต่อใหม่ได้เฉพาะช่วงที่ access token ยังไม่หมดอายุ (ไม่เกิน 15 นาที)
  หลังจากนั้นเชื่อมต่อใหม่ไม่ได้ เพราะ refresh token ถูกยกเลิกแล้ว ส่วน subscription ของ Web Push ไม่ถูกลบ
- ไม่เปลี่ยน entitlement และไม่ข้ามการระงับ: ร้านที่ถูกระงับตั้งรหัสผ่านได้ แต่ login ยังได้ `403` `subscription_inactive`
- ทั้งสอง endpoint รวมกันรับได้ 10 ครั้งต่อนาทีต่อ IP เกินแล้วตอบ `429` ตัวนับนี้แยกจากของการ login
- ประวัติการแก้ไขของร้านมีสองรายการ (`entityType=OwnerRecovery`, `byPlatform: true`): `Created` ตอนขอลิงก์พร้อม**เหตุผลที่ผู้ขอพิมพ์** และ `Updated` ตอนใช้ลิงก์
  ร้านเห็นเหตุผลนี้ ส่วน `X-Platform-Actor` เก็บในฐานข้อมูลแต่ไม่แสดงให้ร้าน

| ค่าใน section `OwnerRecovery` | ความหมาย |
| --- | --- |
| `PublicUrl` | ที่อยู่ https สาธารณะของหน้าเว็บ เช่น `https://pos.example.com` ต้องเป็น root ของโดเมน ไม่รับ http, IP, localhost, ชื่อภายใน (`.local`, `.internal` ฯลฯ), path, query หรือชื่อผู้ใช้ ไม่ตั้งหรือตั้งผิด = ขอลิงก์ไม่ได้ (`503`) ส่วนอื่นทำงานปกติ |
| `LinkMinutes` | อายุลิงก์ ค่าเริ่มต้น 30 ค่านอกช่วง 5–1440 ถูกปรับให้อยู่ในช่วง |
| `RequestsPerMinutePerIp` | ค่าเริ่มต้น 10 |

### ทีมงานผู้ให้บริการเข้าดูร้าน (ดูอย่างเดียว) ✅

ปิดไว้เป็นค่าเริ่มต้น เปิดด้วย `SupportAccess:Enabled=true` และต้องมี `OwnerRecovery:PublicUrl` ที่ถูกต้อง
ลิงก์ขอผ่าน integration API (§7 `POST /tenants/{id}/impersonation`) โดยผู้ขอต้องระบุว่าเป็นใครและเหตุผล

```jsonc
// POST /api/auth/support-session   request (ไม่ต้อง login)
{ "token": "<ค่าหลัง #token= ในลิงก์>" }

// 200: รูปแบบเดียวกับคำตอบของ login แต่ไม่มี cookie และไม่มี refresh token
{
  "accessToken": "eyJ...",
  "expiresAt": "2026-12-01T03:30:00Z",
  "user": { "id": "00000000-0000-0000-0000-000000000000", "email": "<อีเมลของทีมงานที่ platform>",
            "name": "Senic support", "tenantId": "...", "role": "Owner", "isSupport": true }
}
```

- ลิงก์คือ `<PublicUrl>/auth/support#token=...` ใช้เริ่มได้**ครั้งเดียว**ภายใน 5 นาที (`LinkMinutes`) เก็บเฉพาะ SHA-256 ของ token
- ลิงก์ที่ใช้ไม่ได้ไม่ว่าเพราะเหตุใด ได้ `400` `support_link_invalid` เหมือนกัน ร้านที่ถูกระงับได้ `403` `subscription_inactive` เหมือนผู้ใช้ของร้าน และลิงก์ยังไม่ถูกใช้
- access token นี้ไม่มี user id (`sub`) มี role `Owner` เพื่อให้อ่านได้ทุกหน้าที่เจ้าของร้านเห็น และมี claim `supportSession`
  **ทุก request ที่ไม่ใช่ `GET`/`HEAD`/`OPTIONS` ถูกปฏิเสธด้วย `403` `support_read_only` ก่อนถึง controller** ไม่ว่า endpoint ใดและ role ใด
  รวมถึง `/api/auth/logout`, `/api/auth/refresh`, `/api/auth/change-password` และ `/hubs/*` (ไม่มีการแจ้งเตือนสด)
  ยกเว้น `POST /api/auth/login`, `/api/auth/owner-recovery/*` และ `/api/auth/support-session` ซึ่งไม่สนใจ token ที่ส่งมาอยู่แล้ว
- การเข้าดูสิ้นสุดเมื่อ access token หมดอายุ (`SessionMinutes` ค่าเริ่มต้น 30 นาที) ต่ออายุไม่ได้ และยกเลิกก่อนเวลาไม่ได้
  cookie ของผู้ใช้ร้านที่ login อยู่ในเบราว์เซอร์เดียวกันไม่ถูกแตะ
- `GET /api/auth/me` ตอบ `user` แบบเดียวกับด้านบน ผู้ใช้ทั่วไปได้ `isSupport: false`
- ประวัติการแก้ไขของร้านมีสองรายการ (`entityType=SupportSession`, `byPlatform: true`): `Created` ตอนขอลิงก์พร้อม**เหตุผลที่ผู้ขอพิมพ์** และ `Updated` ตอนเริ่มเข้าดู
  ร้านเห็นเหตุผลและเวลา ส่วนอีเมลของทีมงานเก็บในฐานข้อมูลแต่ไม่แสดงให้ร้าน
- ใช้ตัวนับ 10 ครั้งต่อนาทีต่อ IP ร่วมกับ `/api/auth/owner-recovery/*`

| ค่าใน section `SupportAccess` | ความหมาย |
| --- | --- |
| `Enabled` | ค่าเริ่มต้น `false` |
| `LinkMinutes` | อายุลิงก์ ค่าเริ่มต้น 5 ค่านอกช่วง 1–30 ถูกปรับให้อยู่ในช่วง |
| `SessionMinutes` | อายุการเข้าดู ค่าเริ่มต้น 30 ค่านอกช่วง 5–120 ถูกปรับให้อยู่ในช่วง |

### จัดการผู้ใช้ของร้าน ✅

เฉพาะ `Admin` และ `Owner` และเห็นเฉพาะผู้ใช้ของร้านตัวเอง

| Method | Path                             | คำอธิบาย                                             |
| ------ | -------------------------------- | --------------------------------------------------- |
| GET    | `/api/users?page=&pageSize=`     | รายชื่อผู้ใช้ (ที่ใช้งานอยู่ขึ้นก่อน เรียงตามชื่อ) แบ่งหน้าเมื่อส่ง `page` (§1) |
| POST   | `/api/users`                     | เพิ่มผู้ใช้ → `201`, อีเมลซ้ำในร้านเดียวกัน → `409`           |
| PUT    | `/api/users/{id}`                | แก้ชื่อ บทบาท หรือเปิด/ปิดการใช้งาน ส่งเฉพาะ field ที่จะเปลี่ยน |
| POST   | `/api/users/{id}/reset-password` | ตั้งรหัสผ่านใหม่ให้ผู้ใช้ที่ลืม → `204`                         |

```jsonc
// POST /api/users
{ "email": "cashier@shop.com", "name": "สมหญิง", "role": "Cashier", "password": "อย่างน้อย 8 ตัวอักษร" }

// PUT /api/users/{id}  (ทุก field ไม่บังคับ)
{ "name": "สมหญิง รักงาน", "role": "Viewer", "isActive": false }

// ผู้ใช้ในคำตอบ
{ "id": "guid", "email": "...", "name": "...", "role": "Cashier", "isActive": true, "createdAt": "..." }
```

- อีเมลถูกเก็บเป็นตัวพิมพ์เล็ก และแก้ไม่ได้หลังสร้าง
- ปิดการใช้งาน หรือ reset รหัสผ่าน จะยกเลิก refresh token ทั้งหมดของผู้ใช้นั้นทันที
  access token ที่ออกไปแล้วยังใช้ได้จนหมดอายุ (ไม่เกิน 15 นาที)
- `409` เมื่อผู้จัดการพยายามเปลี่ยนบทบาทหรือปิดบัญชีของตัวเอง และเมื่อการแก้จะทำให้ร้านไม่เหลือ `Owner` ที่ใช้งานอยู่
- `403` (`admin_role_restricted`) เมื่อผู้ที่ไม่ใช่ `Admin` สร้างผู้ใช้ role `Admin` เปลี่ยนผู้ใช้เป็น `Admin` หรือ reset รหัสผ่านของ `Admin` (`Owner` ทำสามอย่างนี้ไม่ได้)
- `Admin` มีสิทธิ์เฉพาะในร้านของตัวเอง ไม่มี endpoint ใดของ `/api` ที่เห็นหรือแก้ข้อมูลของร้านอื่น
- `409` (`user_limit_reached`, `params.limit`) เมื่อเพิ่มผู้ใช้หรือเปิดใช้งานผู้ใช้กลับมาเกิน `max_users` ของแพ็กเกจ (เฉพาะเมื่อเปิด enforcement ดู §7)
- ยังไม่มีการลบผู้ใช้ ใช้การปิดการใช้งานแทน เพื่อให้บิลเก่ายังอ้างถึงผู้ขายได้

## 3. Inventory

| Method | Path                                                   | Role         | สถานะ |
| ------ | ------------------------------------------------------ | ------------ | ----- |
| GET    | `/api/inventory?search=&category=&isActive=&lowStock=&negativeStock=` | ทุก role | ✅ |
| GET    | `/api/inventory/categories`                            | ทุก role      | ✅    |
| GET    | `/api/inventory/{id}`                                  | ทุก role      | ✅    |
| GET    | `/api/inventory/barcode/{barcode}`                     | ทุก role      | ✅    |
| GET    | `/api/inventory/low-stock?page=&pageSize=`             | Admin, Owner | ✅    |
| POST   | `/api/inventory`                                       | Admin, Owner | ✅    |
| POST   | `/api/inventory/import?dryRun=`                        | Admin, Owner | ✅    |
| POST   | `/api/inventory/{id}/image`                            | Admin, Owner | ✅    |
| DELETE | `/api/inventory/{id}/image`                            | Admin, Owner | ✅    |
| GET    | `/api/images/{tenantId}/{name}`                        | ไม่ต้อง login  | ✅    |
| PUT    | `/api/inventory/{id}`                                  | Admin, Owner | ✅    |
| DELETE | `/api/inventory/{id}`                                  | Admin, Owner | ✅    |

`GET /api/inventory/low-stock` คืนสินค้าที่เปิดขายและมีจำนวนไม่เกิน `minimumStock` เรียงจากจำนวนน้อยไปมาก แบ่งหน้าเมื่อส่ง `page` (§1)

`DELETE /api/inventory/{id}` ได้ `409` `item_has_sales` เมื่อสินค้าเคยอยู่ในบิล (รวมบิลที่ยกเลิก) เพราะบิลยังอ้างถึงสินค้านั้น ให้ปิดการขาย (`isActive: false`) แทน

```jsonc
// InventoryItem
{
  "id": "guid",
  "sku": "SKU-001",
  "name": "...",
  "description": null,
  "barcode": "885...",
  "price": 120.0,
  "cost": 80.0, // ส่งให้เฉพาะ Admin, Owner และ Viewer (ด้านล่าง)
  "quantity": 25,
  "minimumStock": 5,
  "category": "Drinks",
  "imageUrl": null,
  "isActive": true,
  "createdAt": "...",
}
```

Frontend เปลี่ยนมาใช้ชื่อ field ของ backend: `minimumStock` (เดิมใช้ `minQuantity`)

**`quantity` ติดลบได้** เมื่อบิลที่ขายตอนออฟไลน์ขายเกินจำนวนที่ระบบรู้ (§5 "บิลที่ขายตอนออฟไลน์") หมายถึงของต้องนับใหม่
`negativeStock=true` คืนเฉพาะสินค้าที่จำนวนต่ำกว่า 0 ใช้ร่วมกับตัวกรองอื่นได้ และรวมสินค้าที่ปิดการขายเมื่อไม่ส่ง `isActive`

`quantity` ใน `PUT /api/inventory/{id}` คือจำนวนที่นับได้จริงบนชั้น และแทนที่จำนวนเดิม (−3 กรอก 10 ได้ 10) ไม่ส่ง = ไม่เปลี่ยน ค่าที่ติดลบได้ `400` `quantity_negative`
แอปต้องส่ง field นี้เฉพาะเมื่อผู้ใช้แก้จำนวน ไม่เช่นนั้นฟอร์มที่เปิดค้างไว้จะเขียนทับการขายที่เกิดระหว่างนั้น

**ต้นทุน (`cost`) ไม่ถูกส่งให้พนักงานขาย** ทุกคำตอบที่มี `InventoryItem` (รายการ ค้นหา บาร์โค้ด และรายการเดียว) มี field `cost` เฉพาะเมื่อผู้เรียกเป็น `Admin`, `Owner` หรือ `Viewer` (ผู้ที่เห็นต้นทุนในรายงานอยู่แล้ว รวมถึงการเข้าดูร้านของทีมงานซึ่งเห็นเท่าเจ้าของร้าน) `Cashier` และบทบาทที่ server ไม่รู้จักได้คำตอบที่**ไม่มี field นี้เลย** ไม่ใช่ `0` หรือ `null`
รายงาน Dashboard และประวัติการแก้ไขซึ่งมีต้นทุน ตอบ `403` ให้ `Cashier` และ `Order` ไม่มีต้นทุนสำหรับทุก role
Frontend ไม่เก็บต้นทุนลงในสำเนาสินค้าของหน้าขาย (IndexedDB) ไม่ว่าใครเป็นผู้ดาวน์โหลด เพราะสำเนานั้นใช้ร่วมกันทุกคนที่ใช้เครื่อง

`GET /api/inventory/categories` คืน array ของชื่อหมวดหมู่ที่มีใช้อยู่ เรียงตามตัวอักษร ใช้กับตัวกรองและคำแนะนำในฟอร์ม
รายการสินค้ารองรับการแบ่งหน้า ดูหัวข้อ "การแบ่งหน้า" ในข้อ 1

### รูปสินค้า ✅

- `POST /api/inventory/{id}/image` รับ `multipart/form-data` ที่มีช่อง `file` เป็นรูป JPEG, PNG หรือ WebP ขนาดไม่เกิน 2 MB และช่อง `small` (ไม่บังคับ) เป็นรูปเดียวกันขนาดเล็กสำหรับแสดงในรายการ ไม่เกิน 0.25 MB ตอบเป็น `InventoryItem` ที่ `imageUrl` เป็นที่อยู่ของรูปใหม่ เช่น `/api/images/{tenantId}/3f2c…9a.jpg`
- ชนิดของรูปตัดสินจากเนื้อหาของไฟล์ ไม่ใช่จากชื่อหรือ `Content-Type` ที่ส่งมา ไฟล์ที่ไม่ใช่รูปสามชนิดนี้ (รวม SVG และ HTML) ได้ `400` `image_type` และไฟล์ที่ใหญ่เกินได้ `400` `image_too_large`
  กฎเดียวกันนี้ใช้กับช่อง `small` ด้วย และถ้าช่องใดช่องหนึ่งผิด จะไม่มีรูปใดถูกเก็บ
- รูปใหม่ได้ชื่อใหม่ทุกครั้ง และไฟล์ของรูปเดิมถูกลบ (รวมรูปขนาดเล็ก) `DELETE /api/inventory/{id}/image` ลบรูปและตั้ง `imageUrl` เป็น `null`
- `GET /api/images/{tenantId}/{name}` **ไม่ต้อง login** เพราะ `<img>` ส่ง token ไม่ได้ ชื่อรูปเป็นเลขสุ่ม 32 หลักที่เดาไม่ได้ และรูปสินค้าไม่ใช่ข้อมูลลับ ตอบพร้อม `Cache-Control: immutable` และ `X-Content-Type-Options: nosniff`
- `GET /api/images/{tenantId}/{name}?size=small` ตอบรูปขนาดเล็ก หน้าขายและตารางสินค้าใช้ที่อยู่นี้ รูปที่ไม่มีขนาดเล็ก (รูปที่ตั้งก่อนมีความสามารถนี้ หรือส่งจากโปรแกรมที่ไม่ส่ง `small`) ได้รูปเต็มแทน จึงใช้ที่อยู่นี้ได้กับทุกรูป `imageUrl` ไม่เปลี่ยนรูปแบบ
- Frontend ย่อรูปให้ด้านยาวไม่เกิน 800 พิกเซล (รูปขนาดเล็กไม่เกิน 320) และแปลงเป็น JPEG ก่อนส่ง server ไม่ถอดรหัสหรือแก้ไขรูป รูปเดิมของร้านได้ขนาดเล็กเมื่อตั้งรูปนั้นใหม่
- รูปเก็บบนดิสก์ของ server (volume `uploads`) ไม่อยู่ในไฟล์สำรองของฐานข้อมูล ดู `deploy/README.md`
- การลบสินค้าลบไฟล์รูปของสินค้านั้นด้วย
- `imageUrl` ใน body ของ `POST` และ `PUT /api/inventory` **ถูกละเว้น** รูปตั้งได้ด้วยการอัปโหลดเท่านั้น เพื่อไม่ให้สินค้าสองรายการชี้ไปที่ไฟล์เดียวกัน
- รูปที่เครื่องเคยแสดงแล้วถูกเก็บโดย service worker (สูงสุด 400 รูป) หน้าขายจึงแสดงรูปได้ตอนออฟไลน์ รูปที่ยังไม่เคยแสดงบนเครื่องนั้นไม่มีตอนออฟไลน์

### นำเข้าสินค้าจากไฟล์ ✅

`POST /api/inventory/import` รับ `multipart/form-data` ที่มีช่อง `file` เป็นไฟล์ `.xlsx` (แผ่นงานแรก) หรือ `.csv` (คั่นด้วย comma; อ่านเป็น UTF-8 และถ้าไม่ใช่ UTF-8 อ่านเป็น Windows-874 ซึ่งเป็น "CSV" ธรรมดาของ Excel บน Windows ภาษาไทย) ขนาดไม่เกิน 5 MB และไม่เกิน 5,000 แถว

- แถวแรกเป็นชื่อคอลัมน์ ใช้ชื่อภาษาไทยหรืออังกฤษตามที่หน้าจอส่งออกได้: `SKU`, `ชื่อสินค้า`/`Name`, `บาร์โค้ด`/`Barcode`, `หมวดหมู่`/`Category`, `ราคาขาย`/`Price`, `ต้นทุน`/`Cost`, `คงเหลือ`/`In stock`/`Quantity`, `จุดสั่งซื้อ`/`Reorder point` ต้องมี SKU ชื่อสินค้า และราคาขาย คอลัมน์อื่นที่ไม่รู้จักถูกข้าม
- **SKU ใหม่** ถูกเพิ่มเป็นสินค้า ช่องที่ว่างได้ค่า 0 หรือว่าง
- **SKU ที่มีอยู่แล้ว** ถูกแก้ชื่อ ราคา และช่องอื่นที่ไฟล์มีค่า **แต่จำนวนคงเหลือไม่เปลี่ยน** เพราะสต็อกเปลี่ยนจากการขายและการปรับที่มีประวัติ ไฟล์ที่ส่งออกไว้ก่อนหน้าจึงไม่ย้อนยอดขายที่เกิดหลังจากนั้น ช่องที่ว่างหรือคอลัมน์ที่ไม่มีในไฟล์คงค่าเดิมของสินค้า
- **ทั้งไฟล์หรือไม่มีเลย:** ถ้ามีแถวใดผิด ไม่มีสินค้าใดถูกบันทึก
- `dryRun=true` ตรวจอย่างเดียว ไม่บันทึก หน้าจอเรียกแบบนี้ก่อนเสมอ

```jsonc
// 200
{
  "totalRows": 120, // แถวที่มีข้อมูล ไม่นับแถวว่าง
  "toCreate": 100,
  "toUpdate": 20,
  "stockNotChanged": 3, // แถวของสินค้าเดิมที่จำนวนในไฟล์ไม่ตรงกับคงเหลือปัจจุบัน
  "applied": false, // true เมื่อบันทึกแล้ว
  "errorCount": 2,
  "errors": [
    // สูงสุด 200 รายการแรก; row คือเลขแถวตามที่เห็นในโปรแกรมตาราง
    {
      "row": 14,
      "code": "import_required",
      "params": { "column": "name" },
      "message": "name is required.",
    },
    {
      "row": 20,
      "code": "import_duplicate_sku",
      "params": { "sku": "A-001", "row": 5 },
      "message": "…",
    },
  ],
}
```

- ไฟล์ที่ใช้ไม่ได้ทั้งไฟล์ได้ `400` พร้อม `code`: `import_file_type`, `import_file_unreadable`, `import_file_empty`, `import_missing_column`, `import_too_many_rows`
- ข้อผิดพลาดรายแถว: `import_required`, `import_too_long`, `import_not_a_number`, `import_not_whole`, `import_duplicate_sku`, `import_duplicate_barcode`, `barcode_taken` ค่า `column` ใน `params` เป็นชื่อ field ของสินค้า (`sku`, `name`, `price`, …)
- บาร์โค้ดที่สินค้าอื่นของร้านใช้อยู่ถูกปฏิเสธ แม้ไฟล์เดียวกันจะย้ายบาร์โค้ดออกจากสินค้านั้น ต้องล้างบาร์โค้ดเดิมก่อน
- ยังไม่รองรับ: รูปสินค้า, การปิดใช้งานสินค้าจากไฟล์, และไฟล์ `.xls` รุ่นเก่า

## 4. Customers

| Method | Path                                 | Role                  | สถานะ |
| ------ | ------------------------------------ | --------------------- | ----- |
| GET    | `/api/customers?search=`             | ทุก role               | ✅    |
| GET    | `/api/customers/{id}`                | ทุก role               | ✅    |
| POST   | `/api/customers`                     | Admin, Owner, Cashier | ✅    |
| PUT    | `/api/customers/{id}`                | Admin, Owner          | ✅    |
| DELETE | `/api/customers/{id}`                | Admin, Owner          | ✅    |
| GET    | `/api/customers/{id}/loyalty`        | ทุก role               | ✅    |
| POST   | `/api/customers/{id}/loyalty/earn`   | Admin, Owner, Cashier | ✅    |
| POST   | `/api/customers/{id}/loyalty/redeem` | Admin, Owner, Cashier | ✅    |

```jsonc
// Customer
{
  "id": "guid", "firstName": "...", "lastName": "...", "fullName": "...",
  "email": null, "phone": "08...", "address": null, "dateOfBirth": null,
  "loyaltyPoints": 120, "isActive": true, "createdAt": "..."
}

// POST .../loyalty/earn และ .../loyalty/redeem  request → คืน Customer ที่อัปเดตแล้ว
{ "points": 50, "description": "..." }

// LoyaltyTransaction
{ "id": "guid", "customerId": "guid", "type": "Earned", "points": 50, "orderId": null,
  "description": "...", "createdAt": "..." }
```

`PUT /api/customers/{id}` แก้เฉพาะ field ที่ส่งมา: field ที่ไม่ส่งหรือเป็น `null` คงค่าเดิม ส่วน `email`, `phone`, `address` ที่ส่งเป็นข้อความว่าง (`""`) คือการล้างค่า
อีเมลซ้ำกับลูกค้าอื่นในร้านได้ `409` และ `dateOfBirth` ยังล้างค่าไม่ได้

`search` หาจากชื่อ นามสกุล อีเมล และเบอร์โทร การเทียบเบอร์โทรไม่สนใจขีดและช่องว่างทั้งในคำค้นและในเบอร์ที่เก็บไว้ `0812345678`, `081-234-5678` และ `081 234 5678` จึงหาลูกค้าคนเดียวกันเจอ เบอร์ถูกเก็บและแสดงตามที่พิมพ์ไว้

Frontend เปลี่ยนมาใช้ `firstName` และ `lastName` (เดิมใช้ `name` field เดียว)
ส่วน `totalSpent` และ `visitCount` ที่หน้าจอเดิมแสดง backend ยังไม่มี จึงตัดออกจาก v1

### การตั้งค่าร้าน ✅

| Method | Path                 | Role         | สถานะ |
| ------ | -------------------- | ------------ | ----- |
| GET    | `/api/shop-settings` | ทุก role      | ✅    |
| PUT    | `/api/shop-settings` | Admin, Owner | ✅    |
| GET    | `/api/shop-settings/login-code` | Admin, Owner | ✅    |

```jsonc
// ShopSettings: PUT แทนที่ทุก field ร้านที่ยังไม่เคยบันทึกได้ค่าเริ่มต้นด้านล่าง
{
  "shopName": "",
  "address": null,
  "phone": null,
  "taxId": null, // ตัวเลข 13 หลัก หรือว่าง
  "branch": null,
  "vatMode": "None", // None = ไม่จด VAT | Inclusive = ราคารวม VAT แล้ว | Exclusive = ราคายังไม่รวม VAT
  "vatRatePercent": 7,
  "bahtPerPoint": 0, // ยอดจ่ายกี่บาทต่อ 1 แต้ม, 0 = การขายไม่ให้แต้ม
  "pointValueBaht": 0, // 1 แต้มใช้เป็นส่วนลดได้กี่บาท, 0 = ไม่รับแต้มเป็นส่วนลด
  "receiptFooter": null,
  "cashierMaxDiscountPercent": 100, // เพดานส่วนลดของพนักงานขาย 0-100, 100 = ไม่จำกัด (§5 "เพดานส่วนลดของพนักงานขาย")
  "cashierSeesOwnSales": true, // พนักงานขายดูยอดขายวันนี้ของตนเองได้ (§5 "ยอดขายวันนี้ของตนเอง")
}
```

**สอง field สุดท้ายไม่ถูกแทนที่เมื่อไม่ส่ง** (หรือส่ง `null`) ค่าเดิมคงอยู่ เพราะแอปรุ่นก่อนไม่รู้จัก field ทั้งสอง และการบันทึกจากแอปนั้นต้องไม่ยกเลิกเพดานเงียบ ๆ
ทุกร้านรวมร้านใหม่เริ่มที่ `100` และ `true`

`GET /api/shop-settings/login-code` คืน `{ "loginCode": "K7RM-4WXC" }` (`null` = ร้านยังไม่มีรหัส ให้ใช้ tenant id) อ่านอย่างเดียวและไม่อยู่ใน `ShopSettings`

การเปลี่ยนค่าถูกบันทึกในประวัติการแก้ไข (`entityType=ShopSettings`) และมีผลกับบิลใหม่เท่านั้น

## 5. Orders

| Method | Path                            | Role                  | สถานะ                            |
| ------ | ------------------------------- | --------------------- | -------------------------------- |
| GET    | `/api/orders?from=&to=&status=` | Admin, Owner, Viewer  | ✅                               |
| GET    | `/api/orders/{id}`              | ทุก role               | ✅                               |
| POST   | `/api/orders`                   | Admin, Owner, Cashier | ✅                               |
| POST   | `/api/orders/{id}/cancel`       | Admin, Owner          | ✅                               |
| GET    | `/api/orders/{id}/receipt`      | ทุก role ที่เห็นบิล       | ✅ คืน `application/pdf` (ด้านล่าง) |
| GET    | `/api/orders/mine`              | Admin, Owner, Cashier | ✅ ยอดขายวันนี้ของผู้เรียก (ด้านล่าง) |
| POST   | `/api/orders/discarded`         | Admin, Owner          | ✅ บันทึกว่าทิ้งบิลออฟไลน์ (ด้านล่าง) |
| GET    | `/api/orders/discarded`         | Admin, Owner          | ✅ บิลออฟไลน์ที่ถูกทิ้ง (ด้านล่าง) |

```jsonc
// POST /api/orders  request
{
  "customerId": null,              // null = ลูกค้าทั่วไป (walk-in)
  "paymentMethod": "Cash",         // Cash | CreditCard | DebitCard | QRCode | BankTransfer
  "discountAmount": 0,
  "notes": null,
  "clientOrderId": "guid",         // frontend สร้างเอง ใช้กัน order ซ้ำตอน sync จาก offline
  "expectedNetAmount": 256.8,      // ไม่บังคับ ยอดที่พนักงานเห็นตอนกดบันทึก (ด้านล่าง)
  "offline": {                     // ไม่บังคับ ข้อเท็จจริงของการขาย ใช้เฉพาะเมื่อไม่มี expectedNetAmount (ด้านล่าง)
    "soldAt": "2026-12-23T16:50:00Z", "soldByUserId": "guid",
    "vatMode": "Exclusive", "vatRatePercent": 7, "netAmount": 256.8
  },
  "items": [{ "inventoryItemId": "guid", "quantity": 2, "discount": 0,
              "unitPrice": 120.0 }] // unitPrice ไม่บังคับ ใช้คู่กับ offline เท่านั้น
}

// Order
{
  "id": "guid", "orderNumber": "...", "customerId": null, "customerName": "",
  "totalAmount": 240.0, "discountAmount": 0, "taxAmount": 16.8, "netAmount": 256.8,
  "status": "Completed", "paymentMethod": "Cash", "createdAt": "...", "completedAt": "...",
  "cancelReason": null,            // เหตุผลที่ยกเลิก, null = ยังไม่ยกเลิก หรือยกเลิกโดยไม่ได้ส่งเหตุผล
  // ห้าตัวนี้เป็น null และ customerMissing เป็น false ในบิลที่บันทึกตอนลูกค้ายังอยู่ (ความหมายด้านล่าง)
  "receivedAt": null, "sentByName": null, "deviceSoldAt": null, "tillNetAmount": null,
  "overDiscountLimitPercent": null, "customerMissing": false,
  "items": [{ "id": "guid", "inventoryItemId": "guid", "itemName": "...", "quantity": 2,
              "unitPrice": 120.0, "discount": 0, "subtotal": 240.0,
              "listPrice": null }] // ราคาในระบบตอนบิลมาถึง เฉพาะเมื่อไม่ตรงกับ unitPrice ของบิลออฟไลน์
}
```

`orderNumber` คือ `ORD-yyyyMMdd-XXXXXXXX` วันที่เป็น**วันที่ขายตามเวลาของร้าน** (`Business:TimeZone`) ตรงกับวันที่ในใบเสร็จ ส่วนท้ายเป็นค่าสุ่ม ไม่ใช่เลขเรียงลำดับ

### ใบเสร็จ

Frontend พิมพ์ "ใบเสร็จรับเงิน" จากข้อมูลของบิล (`Order`) และการตั้งค่าร้าน ผ่านหน้าต่างพิมพ์ของเบราว์เซอร์ ซึ่งบันทึกเป็น PDF ได้ ไม่ต้องใช้ endpoint เพิ่ม
ใบเสร็จแสดง VAT ตาม `vatMode` ที่เก็บไว้กับบิล บิลของร้านที่ไม่จด VAT ไม่มีข้อความเรื่องภาษีเลย และบิลที่มี VAT ระบุว่า "เอกสารนี้ไม่ใช่ใบกำกับภาษี"
**ใบเสร็จ PDF** `GET /api/orders/{id}/receipt` คืนไฟล์ PDF ของบิลนั้น (`Content-Disposition: inline; filename=receipt-<เลขที่บิล>.pdf`, `Cache-Control: no-store`)
- เป็นภาษาไทยเสมอ หน้ากว้าง 80 มม. ยาวตามเนื้อหา เนื้อหาเหมือนใบเสร็จที่เว็บแอปพิมพ์: ร้านที่ไม่มี VAT ไม่แสดงภาษีใด ๆ บิลที่มี VAT มีข้อความ "เอกสารนี้ไม่ใช่ใบกำกับภาษี"
- เวลาเป็นเวลาของร้าน (`Business:TimeZone`) ปี พ.ศ. ชื่อ ที่อยู่ และข้อความท้ายใบเสร็จเป็นการตั้งค่าร้าน**ณ ตอนที่ขอไฟล์**
- บิลที่ยกเลิกแล้วยังขอได้ และมีข้อความ "ยกเลิกแล้ว" บิลของร้านอื่นหรือบิลที่ไม่มี ได้ `404`
- ฟอนต์ (Kanit, SIL Open Font License) ฝังอยู่ใน API จึงไม่ขึ้นกับฟอนต์ของ server สร้างด้วย QuestPDF ภายใต้ Community licence ซึ่งใช้ฟรีสำหรับกิจการที่มีรายได้ต่อปีต่ำกว่า 1 ล้านดอลลาร์สหรัฐ

ระบบยังไม่ออกใบกำกับภาษี (ต้องมีเลขที่เอกสารเรียงลำดับและการอนุมัติเครื่องจากกรมสรรพากร)

### ภาษีและส่วนลด ✅

ยอดของบิลคิดที่ server ตามการตั้งค่าของร้าน ณ เวลาที่ขาย และค่าที่ใช้ (`vatMode`, `vatRatePercent`) ถูกเก็บไว้กับบิล บิลเดิมจึงไม่เปลี่ยนเมื่อร้านแก้การตั้งค่า

1. ยอดของแต่ละรายการ = ราคา × จำนวน − ส่วนลดของรายการ (`items[].discount` เป็นบาท)
2. `totalAmount` = ผลรวมของข้อ 1
3. ยอดหลังส่วนลด = `totalAmount` − `discountAmount` (ส่วนลดท้ายบิล เป็นบาท)
4. ภาษีคิดครั้งเดียวต่อบิล ปัดครึ่งสตางค์ขึ้น:
   - `Inclusive`: `netAmount` = ยอดหลังส่วนลด, `taxAmount` = `netAmount` × อัตรา ÷ (100 + อัตรา)
   - `Exclusive`: `taxAmount` = ยอดหลังส่วนลด × อัตรา ÷ 100, `netAmount` = ยอดหลังส่วนลด + `taxAmount`
   - `None`: `taxAmount` = 0, `netAmount` = ยอดหลังส่วนลด

ตัวอย่าง: สินค้ารวม 353.50 ส่วนลดท้ายบิล 17.68 → ยอดหลังส่วนลด 335.82 ได้ `Inclusive`: ภาษี 21.97 จ่าย 335.82, `Exclusive`: ภาษี 23.51 จ่าย 359.33

ส่วนลดที่ติดลบ ส่วนลดของรายการที่มากกว่ายอดของรายการ หรือส่วนลดท้ายบิลที่มากกว่า `totalAmount` ได้ `400`
บิลที่สร้างก่อนมีการตั้งค่านี้ถูกบันทึกเป็น `Exclusive` 7% ตามสูตรที่ใช้ในเวลานั้น (ซึ่งหักส่วนลดท้ายบิลหลังภาษี)

### แต้มจากการขาย ✅

- บิลที่ระบุ `customerId` ได้แต้ม = ปัดลงของ `netAmount` ÷ `bahtPerPoint` ในการบันทึกเดียวกับบิล และคืนมาใน `pointsEarned`
- ลูกค้าทั่วไป (ไม่มี `customerId`) หรือร้านที่ตั้ง `bahtPerPoint` เป็น 0 ไม่ได้แต้ม
- คำขอซ้ำด้วย `clientOrderId` เดิมไม่ให้แต้มซ้ำ
- การยกเลิกบิลหักแต้มที่บิลนั้นให้คืนเท่าเดิม ยอดแต้มของลูกค้าติดลบได้ถ้าใช้แต้มไปแล้ว และแต้มที่ติดลบแลกไม่ได้
- ประวัติแต้มมีรายการชนิด `Earned` และ `Reversed` ที่มี `orderId` และ `description` เป็นเลขที่บิล

### ใช้แต้มเป็นส่วนลด ✅

- `POST /api/orders` รับ `pointsRedeemed` (จำนวนเต็ม) ส่วนลด = `pointsRedeemed` × `pointValueBaht` ของร้าน คืนมาใน `pointsRedeemed` และ `pointsDiscount` ของบิล แยกจาก `discountAmount`
- ส่วนลดจากแต้มหักหลังส่วนลดอื่นและก่อนคิดภาษี เหมือนส่วนลดท้ายบิล ตัวอย่าง (`Inclusive`): สินค้า 500.00 ใช้ 100 แต้ม แต้มละ 0.50 → ลด 50.00 จ่าย 450.00 ภาษี 450 × 7/107 = 29.44
- แต้มที่ได้จากบิลคิดจาก `netAmount` หลังหักส่วนลดจากแต้มแล้ว
- ได้ `400` เมื่อไม่มี `customerId`, ร้านตั้ง `pointValueBaht` เป็น 0, จำนวนแต้มติดลบ หรือส่วนลดจากแต้มทำให้ไม่เหลือยอดที่ต้องจ่าย และได้ `409` เมื่อแต้มของลูกค้าไม่พอ (รวมถึงยอดแต้มที่ติดลบ)
- คำขอซ้ำด้วย `clientOrderId` เดิมไม่หักแต้มซ้ำ และบิลสองใบที่ใช้แต้มก้อนเดียวกันพร้อมกันสำเร็จได้ใบเดียว
- การยกเลิกบิลคืนแต้มที่ใช้ (รายการชนิด `Returned`) และหักแต้มที่บิลนั้นให้ (`Reversed`) ตามตัวเลขที่เก็บไว้กับบิล ไม่ใช่ตามการตั้งค่าปัจจุบัน
- หน้าขายให้ใช้แต้มเฉพาะตอนออนไลน์ และไม่เก็บบิลที่ใช้แต้มไว้ส่งทีหลัง เพราะยอดแต้มในเครื่องอาจไม่เป็นปัจจุบัน
- ใช้ได้กับแต้มที่ร้านให้เองเท่านั้น ถ้ามีบุคคลอื่นจ่ายเงินชดเชยค่าแต้มให้ร้าน ภาษีต้องคิดจากราคาเต็ม ซึ่งระบบไม่รองรับ

พฤติกรรมของ `POST /api/orders`

- `customerId` เป็น `null` ได้ สำหรับลูกค้าทั่วไป
- ส่ง `clientOrderId` เดิมซ้ำจะได้ order เดิมกลับมา ไม่สร้างใหม่และไม่ตัดสต็อกซ้ำ
- สต็อกไม่พอคืน `409` `insufficient_stock` และไม่ตัดสต็อกของรายการใดในบิลนั้น `params.available` ไม่ต่ำกว่า 0 **ยกเว้นบิลที่มี `offline`** ซึ่งถูกบันทึกเสมอ (ด้านล่าง)

### ยอดที่พนักงานเห็น (`expectedNetAmount`) ✅

ใช้กับการขายที่ยังมีพนักงานและลูกค้าอยู่ตรงหน้าเท่านั้น เมื่อส่ง field นี้ server ตรวจเพิ่มสองข้อ **ก่อนบันทึก** และถ้าไม่ผ่านจะไม่บันทึกบิล ไม่ตัดสต็อก และไม่เปลี่ยนแต้ม

| ตรวจ                                                | เมื่อไม่ผ่าน                                                                                                                   |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| สินค้าทุกรายการยังเปิดขาย (`isActive`)                   | `409` `item_not_for_sale` `params`: `name`                                                                                |
| `netAmount` ที่ server คิดได้ เท่ากับ `expectedNetAmount` | `409` `sale_total_changed` `params`: `expected`, `netAmount`, `totalAmount`, `discountAmount`, `pointsDiscount`, `taxAmount` (ยอดใหม่ทุกตัว ความหมายเหมือนใน `Order`) |

- ยอดต่างกันได้เพราะราคาของสินค้า การตั้งค่า VAT หรือค่าของแต้มเปลี่ยนหลังจากหน้าขายโหลดข้อมูล หน้าขายจึงบอกว่ายอดเปลี่ยน แสดงยอดเดิมและยอดใหม่ โหลดสินค้าและการตั้งค่าร้านใหม่ แล้วให้พนักงานแจ้งลูกค้าและยืนยันอีกครั้ง
- **ไม่ส่ง field นี้ = พฤติกรรมเดิมทุกอย่าง** ไม่ตรวจทั้งสองข้อ บิลที่เก็บไว้ในเครื่องและส่งทีหลังต้อง**ไม่**ส่ง field นี้ เพราะลูกค้าจ่ายเงินและออกจากร้านไปแล้ว
- คำขอที่ `clientOrderId` ถูกบันทึกแล้วได้บิลเดิมเสมอ (`201`) โดยไม่ตรวจสองข้อนี้ แม้ราคาจะเปลี่ยนหรือสินค้าถูกปิดการขายหลังจากนั้น

### บิลที่ขายตอนออฟไลน์ (`offline`) ✅

บิลที่ส่งทีหลัง ลูกค้าจ่ายเงินและออกจากร้านไปแล้ว ข้อเท็จจริงของการขายจึงเดินทางมากับบิล **server เชื่อ `offline` และ `items[].unitPrice` เฉพาะเมื่อไม่มี `expectedNetAmount`**
เมื่อมี `expectedNetAmount` ทั้งสองส่วนถูกมองข้ามและใช้กติกาของการขายหน้าร้านทุกข้อ คำขอที่ไม่มีทั้ง `offline` และ `expectedNetAmount` (แอปรุ่นก่อน) ทำงานเหมือนเดิม รวมถึงถูกปฏิเสธเมื่อสต็อกไม่พอ

ทุก field ใน `offline` ไม่บังคับ `null` = เครื่องไม่รู้

| เรื่อง | กติกา |
| --- | --- |
| ส่งซ้ำ | `clientOrderId` ที่บันทึกแล้วได้บิลเดิมที่ไม่เปลี่ยน ก่อนตรวจเรื่องอื่นทั้งหมด |
| เวลา | `createdAt` = `completedAt` = `soldAt` และ `receivedAt` = เวลาที่บิลมาถึง รายงาน ใบเสร็จ และเลขที่บิลใช้วันที่ขาย<br>`soldAt` อยู่ในอนาคตไม่เกิน 5 นาที หรือไม่ได้ส่ง: ใช้เวลาที่มาถึง<br>อยู่ในอนาคตเกินกว่านั้น หรือเก่ากว่า 90 วัน: ใช้เวลาที่มาถึง และเก็บเวลาของเครื่องไว้ใน `deviceSoldAt` ไม่ปฏิเสธบิลเพราะเวลา |
| ผู้ขาย | `soldByUserId` ถูกค้นในร้านนี้ รวมผู้ใช้ที่ปิดบัญชีแล้ว และใช้ชื่อจาก server ไม่ส่งหรือไม่พบ: `soldByName` เป็น `null` ไม่ใช้ชื่อผู้ส่งแทน ชื่อผู้ส่งอยู่ใน `sentByName` |
| ราคา | ใช้ `unitPrice` ที่ขายจริง (0 ถึง 1e10 ปัดเป็น 2 ตำแหน่ง) ถ้าไม่ตรงกับราคาในระบบ เก็บราคาในระบบไว้ใน `listPrice` ไม่ส่ง = ราคาในระบบ |
| ส่วนลด | ตรวจกับราคาที่ขายจริง |
| สต็อก | บันทึกเสมอ `quantity` ของสินค้าติดลบได้ |
| สินค้า | ปิดการขายแล้ว: บันทึกได้ ถูกลบแล้ว: `404` `item_not_found` (ลบได้เฉพาะสินค้าที่ไม่เคยขาย) |
| ลูกค้า | ไม่มีแล้วหรือถูกลบ: บันทึกโดยไม่มีลูกค้าและไม่มีแต้ม และ `customerMissing` เป็น `true` |
| แต้ม | แต้มที่ได้คิดเมื่อบิลมาถึงด้วยการตั้งค่าขณะนั้น บิลที่**ใช้**แต้มได้ `409` `points_offline` |
| ต้นทุน | ต้นทุนของสินค้าเมื่อบิลมาถึง เพราะเครื่องไม่รู้ต้นทุน |

**VAT ของบิลออฟไลน์** ยอดที่ลูกค้าจ่ายไปแล้วเปลี่ยนไม่ได้

1. ใช้การตั้งค่า VAT ปัจจุบันเมื่อการตั้งค่าร้านไม่ได้ถูกแก้หลัง `soldAt` ถ้าแก้หลังจากนั้นใช้ `vatMode` และ `vatRatePercent` ของเครื่อง หรือของปัจจุบันถ้าเครื่องไม่รู้
2. ร้านคิด VAT แบบบวกเพิ่ม (`Exclusive`) แต่เครื่องไม่ได้บวก VAT ให้ลูกค้าเห็น (`None`, `Inclusive` หรือไม่รู้): ถอด VAT ออกจากยอดที่จ่าย คือบันทึกเป็น `Inclusive` ไม่บวกเพิ่มจากยอดที่จ่าย ตัวอย่าง 100.00 → VAT 6.54 จ่าย 100.00
   (ถ้าเครื่องไม่ได้บอก `vatMode` แต่ `netAmount` ของเครื่องตรงกับยอดที่บวก VAT แล้ว แปลว่าลูกค้าจ่าย VAT เพิ่มแล้ว จึงบันทึกเป็น `Exclusive`)
3. ถ้ายอดที่ server คิดได้ยังไม่เท่ากับ `offline.netAmount` บิลถูกบันทึกตามยอดของ server ยอดของเครื่องเก็บไว้ใน `tillNetAmount` (`null` = ตรงกัน หรือเครื่องไม่ได้ส่งยอด) และหน้าบิลแสดงส่วนต่างให้ผู้จัดการ

บิลที่เกินเพดานส่วนลดของพนักงานขายไม่ถูกปฏิเสธ แต่เก็บเพดาน ณ เวลาที่บิลมาถึงไว้ใน `overDiscountLimitPercent` เมื่อผู้ขายเป็นพนักงานขายหรือไม่รู้ว่าใคร

บิลที่ถูกทิ้งแล้ว (ด้านล่าง) ได้ `409` `sale_discarded` `params`: `name`, `time` ใช้กับทุกคำขอที่ไม่มี `expectedNetAmount`

### ทิ้งบิลออฟไลน์ที่ถูกปฏิเสธ ✅

`POST /api/orders/discarded` บันทึกบน server ก่อน แอปลบบิลออกจากเครื่องเมื่อได้ `2xx` เท่านั้น

```jsonc
{
  "clientOrderId": "guid", "soldAt": "...", "soldByUserId": "guid", // สองตัวหลังเป็น null ได้
  "paymentMethod": "Cash", "discountAmount": 0, "total": 75.0,      // ยอดตามที่เครื่องแจ้ง
  "items": [{ "name": "...", "quantity": 3, "unitPrice": 25.0, "discount": 0 }], // 1-500 รายการ
  "refusalCode": "item_not_found", // null ได้
  "reason": "ลงบิลใหม่ด้วยมือแล้ว"   // บังคับ 1-200 ตัวอักษรหลังตัดช่องว่าง
}
```

- เก็บเป็นประวัติการแก้ไขหนึ่งแถว: `entityType` `OfflineSale`, `entityId` = `clientOrderId`, `action` `Deleted`, รายละเอียดอยู่ใน `changes.*.old` (`items` เป็น array ของ `{ name, quantity, unitPrice, discount }`) และเหตุผลอยู่ใน `changes.reason.new`
- ตอบ `200` พร้อมรายการที่บันทึก (รูปแบบเดียวกับใน `GET`) ส่งซ้ำได้ `200` โดยไม่เพิ่มแถว และเหตุผลของครั้งแรกคงอยู่
- บิลถูกบันทึกเป็นการขายแล้ว: `409` `sale_already_recorded` `params`: `number` แอปจึงลบสำเนาในเครื่อง
- การทิ้งและการส่งบิลเดียวกันพร้อมกันเกิดได้อย่างเดียว ไม่มีทางที่บิลถูกบันทึกเป็นการขายและเป็นบิลที่ทิ้งพร้อมกัน

`GET /api/orders/discarded?page=&pageSize=` คืนรายการที่ทิ้ง ใหม่ก่อน แบ่งหน้าเสมอ (ค่าเริ่มต้น 20 สูงสุด 100) **ไม่ขึ้นกับแพ็กเกจ** ต่างจาก `/api/audit-logs` เพราะเงินที่หายต้องเห็นได้ทุกแพ็กเกจ

```jsonc
{ "items": [{ "clientOrderId": "guid", "discardedAt": "...", "discardedByName": "...", "soldAt": "...",
              "soldByName": null, "paymentMethod": "Cash", "discountAmount": 0, "total": 75.0,
              "items": [ /* name, quantity, unitPrice, discount */ ], "refusalCode": "...", "reason": "..." }],
  "total": 1, "page": 1, "pageSize": 20 }
```

### เพดานส่วนลดของพนักงานขาย ✅

- ส่วนลดรายสินค้าทุกรายการ + ส่วนลดท้ายบิล ต้องไม่เกิน `round(Σ ราคา × จำนวน × cashierMaxDiscountPercent ÷ 100)` คิดทั้งบิล แต้มไม่นับ
- ใช้กับ `Cashier` เท่านั้น `Admin` และ `Owner` ไม่ถูกจำกัด `0` = ลดไม่ได้ `100` = ไม่จำกัด
- เกินได้ `409` `discount_over_limit` `params`: `discount`, `percent`, `max` และไม่บันทึกอะไร ใช้กับทุกคำขอยกเว้นบิลออฟไลน์ แอปรุ่นก่อนจึงถูกจำกัดด้วย

### ยอดขายวันนี้ของตนเอง ✅

`GET /api/orders/mine` ไม่มี parameter: บิลของวันนี้ตามเวลาของร้านที่ผู้เรียกเป็นผู้ขาย จากทุกเครื่อง

```jsonc
{ "date": "2026-12-23", "orderCount": 12, "netSales": 3450.0, "cancelledCount": 1,
  "byPaymentMethod": [{ "paymentMethod": "Cash", "orderCount": 9, "netSales": 2100.0 }],
  "orders": [{ "id": "guid", "orderNumber": "...", "createdAt": "...", "paymentMethod": "Cash", "netAmount": 120.0, "status": "Completed" }] }
```

- `orders` คือ 100 บิลล่าสุดรวมบิลที่ยกเลิก ตัวเลขรวมนับทุกใบที่สำเร็จเท่านั้น ไม่มีต้นทุนและไม่มีชื่อลูกค้า
- บิลออฟไลน์นับให้ผู้ขาย ไม่ใช่ผู้ส่ง และนับในวันที่ขาย
- `cashierSeesOwnSales` เป็น `false`: `Cashier` ได้ `403` `own_sales_hidden` ผู้จัดการไม่ถูกจำกัด

### ยกเลิกบิล ✅

`POST /api/orders/{id}/cancel` รับ `{ "reason": "คิดเงินผิด" }` ตอบ `200` และคืนสต็อกกับแต้มตามบิล

- `reason` ถูกตัดช่องว่างหัวท้าย ยาวได้ไม่เกิน 200 ตัวอักษร (เกินได้ `400`) เก็บไว้กับบิลใน `cancelReason` และอยู่ในประวัติการแก้ไขของบิลนั้น
- หน้าจอบังคับให้กรอก แต่ server รับคำขอที่ไม่มี body หรือมีเหตุผลว่าง และเก็บเป็น `null` เพราะแอปรุ่นก่อนที่ยังไม่กดอัปเดตไม่ส่งเหตุผล
- ยกเลิกซ้ำได้ `200` โดยไม่เปลี่ยนอะไร เหตุผลของครั้งแรกคงอยู่
- เหตุผลไม่ถูกพิมพ์ในใบเสร็จ

Frontend เปลี่ยนมาใช้ชื่อ field ของ backend: `totalAmount`, `netAmount`, `discountAmount`, `itemName`,
`unitPrice` ยอดเงินทุกตัวให้ยึดค่าที่ backend คำนวณ ตะกร้าใน frontend แสดงเป็นค่าประมาณเท่านั้น

## 6. Dashboard

| Method | Path                               | Role                 |
| ------ | ---------------------------------- | -------------------- |
| GET    | `/api/dashboard/summary?from=&to=` | Admin, Owner, Viewer |

```jsonc
{
  "totalSales": 15230.5,
  "orderCount": 87,
  "averageOrderValue": 175.06,
  "lowStockCount": 4,
  "negativeStockCount": 0, // สินค้าที่จำนวนติดลบ รวมที่ปิดการขาย ต้องนับของ (§3)
  "salesByDay": [{ "date": "2026-11-26", "total": 5210.0, "orderCount": 31 }],
  "topItems": [
    {
      "inventoryItemId": "guid",
      "name": "...",
      "quantity": 42,
      "total": 5040.0,
    },
  ],
}
```

ค่าเริ่มต้นเมื่อไม่ส่ง `from` และ `to` คือ 7 วันล่าสุด ช่วงยาวสุดที่ขอได้คือ 366 วัน

### รายงานยอดขาย ✅

| Method | Path                                      | Role                 |
| ------ | ----------------------------------------- | -------------------- |
| GET    | `/api/reports/sales?from=&to=`            | Admin, Owner, Viewer |
| GET    | `/api/reports/sales.xlsx?from=&to=&lang=` | Admin, Owner, Viewer |

`from` และ `to` เป็นวันที่ `yyyy-MM-dd` ตามเวลาของร้าน นับรวมทั้งสองวัน ค่าเริ่มต้นคือ 30 วันล่าสุด ช่วงยาวสุด 366 วัน ช่วงที่ผิดได้ `400`

```jsonc
{
  "from": "2026-11-01",
  "to": "2026-11-28",
  "totals": {
    "orderCount": 87,
    "netSales": 15230.5, // ยอดที่ลูกค้าจ่าย
    "taxAmount": 996.39, // VAT ที่อยู่ในหรือบวกเพิ่มจากยอดขาย
    "discounts": 420.0, // ส่วนลดรายสินค้า + ส่วนลดท้ายบิล + ส่วนลดจากแต้ม
    "averageOrderValue": 175.06,
    "cancelledCount": 2, // บิลที่ยกเลิกในช่วงนี้ ไม่อยู่ในตัวเลขอื่น
    "cost": 8120.0, // ต้นทุนของสินค้าที่ขาย เฉพาะรายการที่มีต้นทุนบันทึกไว้
    "grossProfit": 6114.11, // ยอดขายไม่รวม VAT หลังส่วนลดทุกชนิด ลบ cost
    "grossMarginPercent": 42.95,
    "salesWithoutCost": 0, // ยอดขาย (ไม่รวม VAT) ของรายการที่ไม่มีต้นทุน ไม่อยู่ใน cost และ grossProfit
  },
  "byDay": [{ "date": "2026-11-01", "orderCount": 3, "netSales": 540.0 }], // ทุกวันในช่วง รวมวันที่ไม่มียอด
  "byItem": [
    {
      "inventoryItemId": "…",
      "name": "…",
      "category": "เครื่องดื่ม",
      "quantity": 12,
      "amount": 240.0,
      "cost": 120.0, // null เมื่อไม่มีรายการที่รู้ต้นทุน
      "profit": 104.3,
    },
  ],
  "byCategory": [
    {
      "category": null,
      "quantity": 3,
      "amount": 15.0,
      "cost": 7.5,
      "profit": 6.52,
    },
  ], // null = สินค้าที่ไม่มีหมวดหมู่
  "byCashier": [
    {
      "userId": "…",
      "name": "สมหญิง",
      "orderCount": 40,
      "netSales": 7000.0,
      "discounts": 120.0, // ส่วนลดรายสินค้า + ท้ายบิลที่ให้ ไม่รวมแต้ม
      "discountedOrderCount": 6, // จำนวนบิลที่มีส่วนลดนั้น
    },
  ],
  "byPaymentMethod": [
    { "paymentMethod": "Cash", "orderCount": 60, "netSales": 9000.0 },
  ],
  "late": {
    "orderCount": 2, // บิลสำเร็จที่มาถึง server หลังวันที่ขาย อยู่ในตัวเลขข้างบนแล้ว
    "netSales": 180.0,
    "afterMonthEnd": { "orderCount": 1, "netSales": 107.0, "taxAmount": 7.0 }, // เฉพาะที่มาถึงหลังสิ้นเดือนที่ขาย
    "cancelledAfterMonthEnd": { "orderCount": 0, "netSales": 0, "taxAmount": 0 }, // บิลที่ถูกยกเลิกหลังสิ้นเดือนที่ขาย ไม่อยู่ในตัวเลขข้างบน
  },
}
```

- นับเฉพาะบิลสถานะ `Completed` และทุกยอดรวมในฐานข้อมูล ไม่โหลดบิลเข้า memory
- `amount` ของสินค้าและหมวดหมู่เป็นยอดของรายการหลังส่วนลดรายสินค้า ก่อนส่วนลดท้ายบิลและแต้ม จึงรวมกันแล้วอาจไม่เท่า `netSales`
- **กำไรขั้นต้น:** บิลเก็บต้นทุนต่อหน่วยของสินค้า ณ เวลาที่ขาย การแก้ต้นทุนของสินค้าทีหลังจึงไม่เปลี่ยนกำไรของบิลเก่า
  รายได้ของแต่ละรายการคือส่วนแบ่งของยอดบิลที่ไม่รวม VAT และหักส่วนลดทุกชนิดแล้ว: `subtotal × (netAmount − taxAmount) ÷ totalAmount`
  ส่วนลดท้ายบิลและแต้มจึงถูกเฉลี่ยให้ทุกรายการตามยอด และ `profit` ของทุกสินค้ารวมกันเท่ากับ `grossProfit`
- รายการที่ไม่มีต้นทุน คือรายการที่ต้นทุนของสินค้าเป็น 0 (ยังไม่ได้กรอก) ตอนขาย หรือขายก่อนระบบเริ่มเก็บต้นทุน ต้นทุน 0 ไม่ถูกนับว่าเป็นของฟรี เพราะจะทำให้ราคาขายทั้งหมดกลายเป็นกำไร รายการเหล่านี้ ไม่ถูกนับใน `cost` และ `grossProfit`, ยอดของรายการเหล่านี้อยู่ใน `salesWithoutCost`, และ `cost`, `profit` ของสินค้าหรือหมวดหมู่ที่ไม่มีรายการที่รู้ต้นทุนเลยเป็น `null`
- กำไรขั้นต้นยังไม่หักค่าใช้จ่ายอื่นของร้าน และต้นทุนไม่ถูกส่งออกใน `Order` และไม่ถูกส่งใน `InventoryItem` ให้ `Cashier` (§3) พนักงานขายจึงไม่เห็น
- ทุกรายการเรียงจากยอดมากไปน้อย ยกเว้น `byDay` ที่เรียงตามวัน
- `byCashier` มาจากผู้ใช้ที่บันทึกการขาย ซึ่งเก็บไว้กับบิล (`soldByName` ใน `Order`) บิลที่สร้างก่อนมีข้อมูลนี้มี `userId` และ `name` เป็น `null`
- **บิลที่ส่งหลังวันขาย** อยู่ในวันที่ขาย ยอดของวันและเดือนที่ผ่านไปแล้วจึงเปลี่ยนได้ `late` บอกว่าเปลี่ยนเพราะบิลกี่ใบและเงินเท่าไร วันและเดือนเป็นของร้าน
  `afterMonthEnd` และ `cancelledAfterMonthEnd` มีไว้ให้ร้านที่จด VAT ถามผู้ทำบัญชีเรื่องการยื่น ภ.พ.30 เพิ่มเติม ระบบไม่รู้ว่าเดือนใดยื่นแล้ว และรายงานไม่เห็นบิลที่ยังไม่ได้ส่งจากเครื่อง
- `sales.xlsx` เป็นรายงานเดียวกันในไฟล์ Excel แผ่นงานละมุมมอง ตัวเลขเป็นค่าตัวเลขจริง `lang` เป็น `th` (ค่าเริ่มต้น) หรือ `en`

## 7. Subscriptions และ Health

| Method | Path                         | Role        | สถานะ                                             |
| ------ | ---------------------------- | ----------- | ------------------------------------------------- |
| GET    | `/api/subscriptions/current` | ทุก role     | ✅ แพ็กเกจของร้านตัวเอง อ่านอย่างเดียว                  |
| GET    | `/api/announcements`         | ทุก role     | ✅ ประกาศจากผู้ให้บริการที่ร้านตัวเองเห็นตอนนี้ (ด้านล่าง)     |
| GET    | `/health`                    | ไม่ต้อง login | ✅ ตัวแอปทำงาน (liveness) และบอก `version`         |
| GET    | `/health/ready`              | ไม่ต้อง login | ✅ ต่อฐานข้อมูลได้ ถ้าไม่ได้ตอบ `503` ใช้ตัวนี้กับระบบเฝ้าระวัง |

แพ็กเกจถูกสร้าง ต่ออายุ และเปลี่ยนที่ senic-tenants-platform ซึ่งส่งผลมาทาง integration API (ด้านล่าง)
`POST /api/subscriptions`, `GET /api/subscriptions/expiring` และ `POST /api/subscriptions/current/renew` ถูกลบแล้ว (`404`)
ตาราง `Subscriptions` เดิมยังอยู่ในฐานข้อมูลแต่ไม่มีโค้ดใดเขียน มีเพียง integration API ที่อ่านเป็น `legacy` ให้ platform นำเข้า (ด้านล่าง)
ร้านที่มีอยู่ก่อน platform และมีผู้ใช้ ได้ entitlement `version` 0 ตอน migrate: สถานะ `Active` ไม่มี limit มีทุก feature และไม่มี `blockAfter` จึงทำงานได้เหมือนเดิมแม้เปิด `EnforceEntitlements` ก่อน platform ส่งแพ็กเกจมา
ร้านที่มีแถวในตารางนั้นได้แพ็กเกจและ `validUntil` จากแถว ร้านที่ไม่มีแถว (เช่นสร้างด้วย bootstrap เดิม) ได้ `planCode` = `no-plan` ส่วนร้านที่ platform สร้างไม่ได้ (รอ platform ส่ง)

```jsonc
// GET /api/subscriptions/current  (404 = ร้านยังไม่มีแพ็กเกจในระบบ)
{
  "planCode": "pro",
  "planName": "Pro",
  "status": "Active", // Trial | Active | PastDue | Suspended | Cancelled | Expired
  "validUntil": "2027-01-31T00:00:00Z", // null = ไม่มีวันสิ้นสุด
  "blockAfter": null, // เวลาที่ร้านหยุดทำงานแม้สถานะยังอนุญาต, null = ไม่หยุดตามเวลา
  "daysUntilExpiry": 63, // ติดลบเมื่อเลยแล้ว, null เมื่อไม่มีวันสิ้นสุด
  "limits": { "max_users": 5, "max_products": -1 }, // -1 = ไม่จำกัด
  "features": ["reports_export", "audit_log"],
  "usage": { "max_users": 3, "max_products": 120 },
  "enforced": false, // PlatformIntegration:EnforceEntitlements
  "mayWork": true, // ร้านใช้งานได้ตอนนี้หรือไม่ ตามนาฬิกาของ server และกติกาเดียวกับ login เป็น true เสมอเมื่อ enforced เป็น false
}
```

หน้าแพ็กเกจแสดงว่าร้านใช้งานไม่ได้เฉพาะเมื่อ `enforced` เป็น `true` และ `mayWork` เป็น `false` โดยบอกเหตุผลจากสถานะหรือ `blockAfter` ไม่ใช้นาฬิกาของเครื่องตัดสิน
เมื่อ `enforced` เป็น `false` (ช่วงย้ายไป platform หรือ rollback) หน้านี้แสดงแพ็กเกจ สถานะ และวันที่ตามที่เก็บไว้ พร้อมบอกว่ายังไม่จำกัดร้าน และไม่แสดงคำเตือนเรื่องหมดอายุ ค้างชำระ หรือหยุดใช้งาน
เมื่อใกล้ถึง `blockAfter` หน้านี้ถาม server ซ้ำทุกนาทีจนกว่า server จะตอบว่าร้านหยุดแล้ว

### สิ่งที่แพ็กเกจควบคุม (enforcement) ✅

ทั้งหมดนี้ทำงานเฉพาะเมื่อ `PlatformIntegration:EnforceEntitlements=true` (ค่าเริ่มต้น `false` = ทำงานเหมือนก่อนมีแพ็กเกจทุกอย่าง)

| สิ่งที่ตรวจ                                                                                     | เมื่อไม่ผ่าน                                              |
| ------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Login และ refresh: ต้องมี entitlement สถานะ Trial, Active หรือ PastDue และยังไม่เลย `blockAfter` | `403` `subscription_inactive` (login ตรวจหลังรหัสผ่านถูก) |
| `max_users`: ผู้ใช้ที่ใช้งานอยู่ เมื่อเพิ่มหรือเปิดใช้งานกลับ                                               | `409` `user_limit_reached`                            |
| `max_products`: จำนวนสินค้า เมื่อสร้างและนำเข้าจากไฟล์ (รวม `dryRun`)                              | `409` `product_limit_reached`                         |
| `reports_export`: `GET /api/reports/sales.xlsx`                                             | `403` `feature_not_in_plan`                           |
| `item_import`: `POST /api/inventory/import`                                                 | `403` `feature_not_in_plan`                           |
| `audit_log`: `GET /api/audit-logs` (ยังบันทึกเสมอ)                                             | `403` `feature_not_in_plan`                           |
| `push_notifications`: `POST /api/push/subscriptions` และการส่ง push                          | `403` `feature_not_in_plan` / ไม่ส่ง                    |

การนับเทียบ limit กับการบันทึกของใหม่ทำใน transaction เดียวที่ถือ advisory lock ของ PostgreSQL ต่อร้านต่อ limit
request ที่มาพร้อมกันจึงผ่านทีละตัว และไม่มีทางรวมกันเกิน limit (รวมการนำเข้าไฟล์หลายไฟล์พร้อมกัน)

Frontend ซ่อนปุ่มและเมนูของ feature ที่แพ็กเกจไม่มีเมื่อ `enforced` เป็น `true`

### Integration API สำหรับ senic-tenants-platform ✅

สัญญาอยู่ที่ `senic-tenants-platform/contracts/product-integration.v1.yaml` (สำเนาใน repo นี้ที่ `contracts/` คือรุ่น 1.3.0 ส่วน `/capabilities` ยังตอบ `contractVersion` = `1.2` เพราะ 1.3.0 เพิ่มเพียงคำตอบ 403 `support_access_not_granted` ของการเข้าสู่ระบบแทน tenant ซึ่ง POS ตอบ 501) และกฎการเข้าถึงที่ `docs/integration-security.md` ของ repo นั้น
Path ขึ้นต้นด้วย `/internal/platform/v1` ไม่อยู่ใน Swagger และไม่ใช้ JWT

| Method | Path                          | คำอธิบาย                                                                                                                                                                                                 |
| ------ | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/capabilities`               | `product` = `pos`, `ownerLoginField` = `email`, `ownerLoginScope` = `tenant`, limit/feature ด้านบน, `supportsImpersonation` = `true` เฉพาะเมื่อเปิด `SupportAccess` และมี `PublicUrl` ที่ถูกต้อง (ค่าเริ่มต้น `false`), `supportsAnnouncements` = `true`, `supportsLegacyImport` = `true`, `supportsOwnerRecovery` = `true` |
| GET    | `/legacy/plans`               | `{ "items": [...] }` แพ็กเกจที่ POS ขายเองก่อนมี platform สำหรับการนำเข้า (ด้านล่าง) อ่านอย่างเดียว ตอบเหมือนเดิมทุกครั้ง                                                                                                |
| GET    | `/tenants?page=&pageSize=`    | ร้านทั้งหมด (เก่าไปใหม่) พร้อม `loginCode`, entitlement และ `legacy`                                                                                                                                                       |
| GET    | `/tenants/{id}`               | ร้านเดียว, `404` `tenant_not_found`                                                                                                                                                                       |
| PUT    | `/tenants/{id}`               | สร้าง (`201`: ร้าน, ShopSettings, ผู้ใช้ Owner ใน transaction เดียว) หรือแก้เฉพาะข้อมูลร้าน (`200`) ส่งซ้ำได้ผลเท่าเดิม                                                                                                 |
| PUT    | `/tenants/{id}/entitlement`   | เก็บเมื่อ `version` สูงกว่าที่มี และตอบ entitlement ที่ใช้อยู่เสมอ (`200`)                                                                                                                                           |
| GET    | `/tenants/{id}/usage`         | `metrics`: `max_users` (ผู้ใช้ที่ใช้งานอยู่), `max_products` (สินค้า)                                                                                                                                             |
| GET    | `/tenants/{id}/owners` | `{ "items": [{ "id", "displayName", "email" }] }` เฉพาะ Owner ที่ใช้งานอยู่, `404` `tenant_not_found` |
| POST   | `/tenants/{id}/owner-recovery` | ขอลิงก์กู้บัญชีเจ้าของร้าน (ด้านล่าง) |
| POST   | `/tenants/{id}/impersonation` | ขอลิงก์ให้ทีมงานเข้าดูร้านแบบดูอย่างเดียว body `{ "actor", "reason" }` ตอบ `200` `{ "loginUrl", "expiresAt" }` ลิงก์มีอยู่ในคำตอบนี้ครั้งเดียว ห้ามเขียนลง log<br>`400` `invalid_request`, `404` `tenant_not_found`, `404` `no_active_user` (ร้านไม่มี Owner ที่ใช้งานอยู่) และ `501` `impersonation_not_supported` เมื่อไม่ได้เปิด ไม่ว่า body เป็นอะไร |
| GET    | `/announcements`              | `{ "items": [...] }` ประกาศทั้งหมดที่ platform ส่งมาและยังไม่ถอน (รวมที่ยังไม่ถึงเวลาหรือหมดเวลาแล้ว)                                                                                                                 |
| PUT    | `/announcements/{id}`         | เก็บเมื่อ `version` สูงกว่าที่มี (หรือยังไม่มี) และตอบประกาศที่ถืออยู่เสมอ (`200`) `id` ใน body ต้องตรงกับใน path                                                                                                          |
| DELETE | `/announcements/{id}`         | ถอนประกาศ `204` เสมอ รวมถึง id ที่ไม่มี                                                                                                                                                                      |

- ตอบเฉพาะบน internal port (`PlatformIntegration:InternalPort`, ค่าเริ่มต้น `8081`) จากที่อยู่ใน `AllowedNetworks` (ดูจาก TCP peer จริง ไม่ใช่ `X-Forwarded-For`) ไม่ผ่านข้อใด → `404` เหมือน path ที่ไม่มี
- `X-Platform-Key` ต้องตรงกับ SHA-256 (hex ตัวเล็ก) ตัวใดตัวหนึ่งใน `KeyHashes` ไม่เช่นนั้น `401` `invalid_platform_key` ถ้าไม่ได้ตั้ง hash เลย ทุก request ได้ `404`
- Internal port ตอบเฉพาะ integration API และ `/health` ส่วน `/api` และ `/hubs` ได้ `404` บน port นั้น nginx ของ frontend ตอบ `404` ให้ `/internal/` เสมอ
- การเขียนบันทึกลง audit log ของร้านพร้อม `X-Platform-Actor` (ในคำตอบของ `GET /api/audit-logs` เป็น `byPlatform: true` และ `userId` ว่าง)
- `owner.email` ซ้ำกับผู้ใช้ของร้านอื่นได้ (อีเมลไม่ซ้ำเฉพาะในร้านเดียวกัน) จึงไม่มีกรณี `409 owner_login_taken` ผู้ใช้ login ด้วยรหัสร้าน (หรือ tenant id) + อีเมล
  capabilities จึงตอบ `ownerLoginScope: "tenant"` เพื่อให้ platform แจ้ง `loginCode` ของร้านให้เจ้าของร้าน
- `loginCode` อยู่ในข้อมูลร้านของ `GET /tenants`, `GET /tenants/{id}` และคำตอบของ `PUT /tenants/{id}` (`201` และ `200` มี body เหมือนกัน) เป็น `null` ได้เฉพาะร้านที่ยังไม่มีรหัส

### การขอลิงก์กู้บัญชีเจ้าของร้าน ✅

```jsonc
// POST /internal/platform/v1/tenants/{id}/owner-recovery  → 201
{ "requestId": "uuid", "ownerId": "uuid", "reason": "1–500 ตัวอักษร" }
{ "recoveryUrl": "https://pos.example.com/auth/recovery#token=...", "expiresAt": "2026-11-30T08:30:00Z" }
```

- `ownerId` มาจาก `GET /tenants/{id}/owners` ผู้ให้บริการเป็นผู้เลือก POS ไม่เลือกให้ และอีเมลที่ใช้ส่งลิงก์ต้องเป็นอีเมลที่ POS ตอบเท่านั้น
- `recoveryUrl` มีอยู่ในคำตอบนี้ครั้งเดียว POS ไม่เก็บและไม่แสดงซ้ำ `requestId` ที่เคยใช้แล้ว (ร้านใดก็ตาม) ได้ `409` `recovery_already_requested` เสมอ
  ถ้าคำตอบหาย ให้ขอใหม่ด้วย `requestId` ใหม่ ซึ่งยกเลิกลิงก์เดิมด้วย ห้ามเขียน `recoveryUrl` ลง log
- `400` `invalid_request`, `404` `tenant_not_found`, `404` `owner_not_found` (ไม่ใช่ Owner ที่ใช้งานอยู่ของร้านนี้), `503` `recovery_not_configured` (ไม่ได้ตั้ง `OwnerRecovery:PublicUrl` หรือตั้งผิด และไม่มีลิงก์ถูกสร้าง)
  สัญญา 1.2.0 ให้ product ตอบ `409` `platform_write_busy` ที่นี่ได้ POS ไม่เคยตอบ: คำขอของ Owner คนเดียวกันรอกันด้วย lock ไม่มีการลองใหม่ที่หมดรอบ
- บันทึก `X-Platform-Actor` และเหตุผลลง audit log ของร้าน พฤติกรรมของลิงก์อยู่ใน §2

### การนำเข้าแพ็กเกจเดิม (legacy import) ✅

Platform สร้างแพ็กเกจของตัวเองจาก `GET /legacy/plans` ครั้งเดียว แล้วให้ subscription แต่ละร้านตาม `legacy` ของร้าน จากนั้นจึงเปิด `EnforceEntitlements`
ทั้งสองอย่างอ่านจากตาราง `Subscriptions` เดิมอย่างเดียว ไม่เขียนอะไร (โค้ดอยู่ที่ `LegacyCatalog`)

- **แพ็กเกจ:** `basic` (Basic, 299), `pro` (Pro, 599), `enterprise` (Enterprise, 1499) ต่อเดือน ตามราคาของ `SubscriptionService` เดิม `yearlyPrice` = `null` และ `isActive` = `true`
  ทุกแพ็กเกจมีทุก limit key ของ capabilities เป็น `-1` (ไม่จำกัด) และทุก feature เพราะก่อนมี platform ไม่มีอะไรถูกจำกัดหรือปิด
- **`legacy` ของร้าน** (ใน `GET /tenants`, `GET /tenants/{id}` และคำตอบของ `PUT /tenants/{id}`) = แถวของร้านในตาราง `Subscriptions` หรือ `null` ถ้าไม่มี
  แปลงแบบเดียวกับที่ migration สร้าง entitlement `version` 0 จากแถวเดียวกัน:
  `planCode` จาก `Plan` (Basic → `basic`, Pro → `pro`, อื่น ๆ → `enterprise`),
  `status` = `Active` เสมอ ไม่ว่า `Status` เดิมเป็นอะไร (ก่อนมี platform ไม่มีโค้ดใดหยุดร้านตาม `Status`: login ดูแค่ผู้ใช้ และ `SubscriptionService` เดิมเขียนแต่ `Active` ทุกร้านที่มีแถวจึงทำงานอยู่วันนี้),
  `validUntil` = `EndDate` เฉพาะเมื่อยังไม่ถึง ถ้าถึงหรือเลยแล้วเป็น `null` (ด้านล่าง), `billingCycle` = `Monthly`, `price` = `MonthlyFee` ของร้าน (ไม่ใช่ราคาตั้ง)
- **`EndDate` ที่เลยมาแล้ว** พบได้บ่อยในร้านที่ยังทำงานอยู่ เพราะของเดิมไม่เคยหยุดร้านตามวันที่และไม่มีการต่ออายุอัตโนมัติ และวันนี้ก็ไม่มีโค้ดใดอ่าน `EndDate` เพื่อหยุดร้าน ทั้งตอนปิดและเปิด `EnforceEntitlements`
  (entitlement `version` 0 ของร้านเป็น `Active` และไม่มี `blockAfter`) ร้านแบบนี้จึงรายงาน `status` = `Active` และ `validUntil` = `null` คือ "ทำงานอยู่ ไม่มีวันสิ้นสุด"
  เพราะ platform เก็บวันสิ้นสุดที่ได้รับไว้เสมอ และนำเข้าร้านที่วันสิ้นสุดถึงแล้ว (`validUntil` <= เวลาของ platform ตัดที่ไมโครวินาที) เป็นร้านที่หมดอายุ (Expired หรือ PastDue ในช่วง grace) ส่วนร้านที่ไม่มีวันสิ้นสุดจะทำงานต่อถึงวันที่ผู้ดูแล platform เลือก (open-end date)
  POS ตัดวันที่ที่ไมโครวินาทีแบบเดียวกันและรายงานเฉพาะเมื่อ `EndDate` > เวลาปัจจุบัน ณ วินาทีที่ถึง `EndDate` พอดีคำตอบจึงเป็น `null` แล้ว ร้านที่วันสิ้นสุดยังไม่ถึงรายงานวันที่ตามเดิม
  ไม่มีค่าใดของแถวเดิมที่แปลว่าร้านหยุดทำงาน `legacy` ของ POS จึงไม่เคยเป็น `Suspended`, `Cancelled` หรือ `Expired`
- **`legacy` = `null`** ไม่ได้แปลว่าร้านหยุดทำงาน ร้านที่มีอยู่ก่อน platform ถือ entitlement `version` 0 แพ็กเกจ `no-plan` อยู่แล้ว (ด้านบน) ถ้า platform ไม่ส่งอะไรให้ ร้านนั้นก็ทำงานต่อได้
- `legacy` ไม่เปลี่ยนตาม entitlement ที่ platform ส่งมา เป็นข้อมูลของร้านก่อนมี platform เสมอ สิ่งที่กำหนดมีแค่แถวเดิมกับเวลาปัจจุบัน (`validUntil` กลายเป็น `null` เองเมื่อถึง `EndDate` โดยไม่มีอะไรถูกเขียน)

```jsonc
// GET /internal/platform/v1/tenants/{id}  (field อื่นของร้านละไว้)
{
  "legacy": {
    "planCode": "pro",
    "status": "Active", // Trial | Active | PastDue | Suspended | Cancelled | Expired
    "validUntil": "2027-06-30T17:00:00Z", // EndDate ที่ยังไม่ถึง, null เมื่อถึงหรือเลยแล้ว (ร้านยังทำงานอยู่ ไม่มีวันสิ้นสุด)
    "billingCycle": "Monthly",
    "price": 599.0, // MonthlyFee
  }, // null = ไม่มีแถวในตาราง Subscriptions
}
```

### ประกาศจากผู้ให้บริการ ✅

ประกาศมาจาก senic-tenants-platform เท่านั้น (POS ไม่มีประกาศของตัวเอง) เก็บในตาราง `PlatformAnnouncements` และไม่มี endpoint ใดใน `/api` ที่เขียนได้

- **body ของ PUT** ตาม schema `Announcement` ของสัญญา: `title` 1–200 ตัวอักษร, `message` 1–2000 (ช่องว่างหรือขึ้นบรรทัดล้วนก็นับ ไม่ตัดออก), `severity` = `Info` | `Warning` | `Critical`,
  `audience.planCodes` ไม่เกิน 100 รายการ (รายการละไม่เกิน 50), `audience.tenantIds` ไม่เกิน 1000 ไม่ตรง → `400` `invalid_request`
  เวลาเก็บเป็น UTC ละเอียดถึง microsecond ข้อความเก็บตามที่ได้รับทุกตัวอักษร
- **ใครเห็น:** ทั้งสองรายการว่าง = ทุกร้าน ไม่เช่นนั้นร้านที่ id อยู่ใน `tenantIds` หรือ `planCode` ของ entitlement ปัจจุบันอยู่ใน `planCodes` (ร้านที่ยังไม่มี entitlement จับคู่ได้ด้วย id เท่านั้น)
- **เมื่อไร:** `startsAt <= ตอนนี้ < endsAt` (`endsAt` เป็น `null` = จนกว่าจะถอน)
- การสร้าง แก้ และถอน ถูกบันทึกใน audit log พร้อม `X-Platform-Actor` (`entityType` = `PlatformAnnouncement`) ด้วย tenant id ว่าง (`Guid.Empty`) เพราะไม่ใช่ของร้านใด จึงไม่อยู่ในประวัติของร้านไหน

```jsonc
// GET /api/announcements  ร้านมาจาก access token เสมอ เรียงจากรุนแรงมากไปน้อย แล้วใหม่ไปเก่า ไม่มี audience ในคำตอบ
[
  {
    "id": "guid",
    "version": 3, // เพิ่มทุกครั้งที่ platform แก้
    "title": "ปิดปรับปรุงระบบคืนนี้",
    "message": "ระบบจะปิดตั้งแต่ 01:00\nถึง 02:00", // plain text ขึ้นบรรทัดใหม่ได้ ห้ามแสดงเป็น HTML
    "severity": "Warning",
    "startsAt": "2026-11-29T12:00:00Z",
    "endsAt": null,
  },
]
```

Frontend แสดงเป็นแถบเหนือทุกหน้า เป็นข้อความล้วน (`white-space: pre-line`) ผู้ใช้ปิดแต่ละประกาศได้ และเครื่องจำไว้ใน `localStorage` ต่อผู้ใช้ตาม id และ `version` ประกาศที่ถูกแก้จึงแสดงอีกครั้ง
แถบตรวจ `startsAt`/`endsAt` ซ้ำด้วยนาฬิกาของเครื่อง ประกาศที่ถึง `endsAt` จึงหายตรงเวลา แม้ยังไม่ได้ดึงรายการใหม่หรือเครื่องออฟไลน์อยู่

### ประวัติการแก้ไข (Audit trail) ✅

`GET /api/audit-logs` เฉพาะ `Admin` และ `Owner` เรียงจากใหม่ไปเก่า

| Query        | ความหมาย                                                                                                         |
| ------------ | ---------------------------------------------------------------------------------------------------------------- |
| `entityType` | `InventoryItem`, `Customer`, `Order`, `User`, `ShopSettings`, `Tenant`, `TenantEntitlement`, `OwnerRecovery`, `SupportSession` หรือ `OfflineSale` (ไม่ใส่ = ทุกประเภท) |
| `entityId`   | ใช้คู่กับ `entityType` เพื่อดูประวัติของรายการเดียว                                                                        |
| `page`       | เริ่มที่ 1 (ค่าเริ่มต้น 1)                                                                                               |
| `pageSize`   | ค่าเริ่มต้น 20 สูงสุด 100 ค่าที่เกินช่วงถูกปรับให้อยู่ในช่วง                                                                      |

```jsonc
{
  "items": [
    {
      "id": "guid",
      "createdAt": "2026-11-27T04:10:00Z",
      "userId": "guid",
      "userName": "สมชาย", // null ถ้าไม่มีบัญชีนี้แล้ว หรือเมื่อ byPlatform เป็น true
      "byPlatform": false, // true = ผู้ให้บริการ (senic-tenants-platform) เป็นผู้แก้ userId จะว่าง
      "action": "Updated", // Created | Updated | Deleted
      "entityType": "InventoryItem",
      "entityId": "guid",
      "entityLabel": "ข้าวสาร 1 กก.", // ชื่อสินค้า เลขบิล ชื่อลูกค้า หรืออีเมลผู้ใช้ ณ เวลานั้น
      "changes": {
        "quantity": { "old": 3, "new": 20 },
        "price": { "old": 42, "new": 45 },
      },
    },
  ],
  "total": 57,
  "page": 1,
  "pageSize": 20,
}
```

สิ่งที่ถูกบันทึก (เขียนใน transaction เดียวกับการแก้ไขนั้น และไม่มี endpoint สำหรับแก้หรือลบ):

- **สินค้า:** เพิ่ม แก้ไข (รวมการแก้จำนวนคงเหลือด้วยมือ) ลบ
- **ลูกค้า:** เพิ่ม แก้ไข ลบ และการเพิ่มหรือแลกแต้มด้วยมือ
- **บิล:** การเปลี่ยนสถานะ คือการยกเลิกบิล พร้อมเหตุผล (`cancelReason`) เมื่อมี
- **ผู้ใช้:** เพิ่ม เปลี่ยนชื่อ สิทธิ์ หรือสถานะ และการเปลี่ยนรหัสผ่าน ซึ่งแสดงเป็น `"passwordHash": { "old": "***", "new": "***" }`
  ไม่มีการเก็บรหัสผ่านหรือ hash ในประวัติ
- **บิลออฟไลน์ที่ทิ้ง:** (`OfflineSale`) ใคร เมื่อไร ยอด รายการ และเหตุผล (§5 "ทิ้งบิลออฟไลน์ที่ถูกปฏิเสธ")
- **จากผู้ให้บริการ:** การสร้างและแก้ข้อมูลร้าน (`Tenant`) และแพ็กเกจ (`TenantEntitlement`, ฟิลด์ `limits` และ `features` เป็น JSON ที่ได้รับมา)
  และการขอและการใช้ลิงก์กู้บัญชีเจ้าของร้าน (`OwnerRecovery`)
  ผ่าน integration API (`byPlatform: true`)

สิ่งที่ไม่ถูกบันทึก: **การขาย** เพราะบิลคือหลักฐานอยู่แล้ว (ผู้ขายถูกเก็บในคอลัมน์ `CreatedBy` ของบิล แต่ยังไม่ส่งออกทาง API)
สต็อกและแต้มที่เปลี่ยนเพราะการขายหรือการยกเลิกบิลจึงไม่ปรากฏซ้ำ และการแก้ไขที่ไม่มีผู้ใช้ login (เช่นบัญชีแรกจาก bootstrap) ก็ไม่ถูกบันทึก ยกเว้นรายการจากผู้ให้บริการด้านบน
ยังไม่มีการลบประวัติเก่าอัตโนมัติ

## 8. Real-time และ Push

### SignalR hub ✅

เชื่อมต่อที่ `/hubs/notifications` ต้องส่ง access token (SignalR client ส่งให้ผ่าน `accessTokenFactory`)
Hub ส่งข้อมูลทางเดียว client ไม่ต้องเรียก method ใด ผู้ใช้ได้รับเฉพาะ event ของ tenant ตัวเอง

| Event          | ส่งเมื่อ                                   | ผู้รับ                  |
| -------------- | --------------------------------------- | -------------------- |
| `OrderCreated` | บันทึกการขายสำเร็จ                         | Admin, Owner, Viewer |
| `LowStock`     | การขายทำให้สินค้าลดลงถึงจุดสั่งซื้อ (แจ้งครั้งเดียว) | Admin, Owner         |

```jsonc
// OrderCreated
{ "orderId": "guid", "orderNumber": "ORD-...", "netAmount": 256.8 }

// LowStock
{ "inventoryItemId": "guid", "name": "...", "quantity": 9, "minimumStock": 10 }
```

- `LowStock` ส่งเฉพาะตอนที่จำนวนข้ามจากมากกว่าจุดสั่งซื้อลงมาถึงหรือต่ำกว่า และตอนที่ข้ามจาก 0 หรือมากกว่าลงไปติดลบ (ต้องนับของ) การขายครั้งถัดไปของสินค้าที่ต่ำอยู่แล้วไม่แจ้งซ้ำ บิลหนึ่งแจ้งสินค้าหนึ่งครั้ง
- การแก้จำนวนผ่าน `PUT /api/inventory/{id}` และการยกเลิกบิลยังไม่ส่ง event
- ถ้าส่ง event ไม่สำเร็จ การขายยังสำเร็จตามปกติ
- เมื่อรัน API หลาย instance ต้องเพิ่ม backplane (เช่น Redis) ไม่เช่นนั้น event จะไปถึงเฉพาะผู้ใช้ที่ต่ออยู่กับ instance เดียวกัน

Vite dev server และ nginx ของ frontend ตั้ง proxy ให้ `/hubs` ไว้แล้ว

### Web Push ✅

แจ้งเตือนที่ไปถึงเครื่องแม้ปิดแอปอยู่ ตอนนี้ส่งเรื่องเดียวคือสินค้าถึงจุดสั่งซื้อ (เหตุการณ์เดียวกับ `LowStock`)
ให้ผู้ใช้ role Admin และ Owner ของ tenant นั้น ทุก role ลงทะเบียนเครื่องได้ แต่ role อื่นยังไม่มีเรื่องที่ส่งให้

| Method | Path                      | คำอธิบาย                                                           |
| ------ | ------------------------- | ----------------------------------------------------------------- |
| GET    | `/api/push/public-key`    | VAPID public key สำหรับ subscribe คืน `404` ถ้า server ไม่ได้ตั้งค่า push |
| POST   | `/api/push/subscriptions` | ลงทะเบียนเบราว์เซอร์นี้ให้ผู้ใช้ปัจจุบัน คืน `204`                             |
| DELETE | `/api/push/subscriptions` | ยกเลิก (ส่ง `endpoint` ใน body) คืน `204` เสมอ                       |

```jsonc
// POST /api/push/subscriptions  (ค่าจาก PushSubscription.toJSON() ของเบราว์เซอร์ + ภาษา)
{
  "endpoint": "https://fcm.googleapis.com/fcm/send/...",
  "keys": { "p256dh": "...", "auth": "..." },
  "language": "th"               // th | en ใช้เขียนข้อความแจ้งเตือน
}

// ข้อมูลที่ service worker ได้รับ
{ "title": "สินค้าใกล้หมด", "body": "... เหลือ 4 (จุดสั่งซื้อ 5)", "tag": "low-stock-<itemId>", "url": "/inventory" }
```

- `endpoint` ต้องเป็น `https` และอยู่ใน host ของ push service ที่อนุญาต (`Push:AllowedHosts`) ไม่เช่นนั้นคืน `400`
  เพราะ server จะส่ง request ไปยัง URL นี้ จึงต้องกันไม่ให้ชี้ไปที่อื่น
- เบราว์เซอร์หนึ่งตัวมี subscription เดียว ถ้าผู้ใช้อีกคนลงทะเบียนเครื่องเดิม เครื่องนั้นจะเป็นของคนล่าสุด
- Frontend ยกเลิก subscription ให้เองเมื่อออกจากระบบ
- Subscription ที่ push service แจ้งว่าไม่มีแล้ว (`404`/`410`) จะถูกลบอัตโนมัติ
- การส่งทำในคิวเบื้องหลังของ API การขายจึงไม่ต้องรอ ถ้า API หยุดทำงาน รายการที่ค้างในคิวจะหายไป

## 9. รายละเอียดที่ควรรู้

- **Login สำหรับพัฒนา**: เมื่อรันใน Development ระบบ seed ผู้ใช้ `admin@demo.test`, `owner@demo.test`,
  `cashier@demo.test` และ `viewer@demo.test` ใน tenant `11111111-1111-1111-1111-111111111111`
  (รหัสร้าน `DEMO-SHOP` ในฐานข้อมูลที่ seed ใหม่ ฐานข้อมูลเดิมได้รหัสสุ่มจาก migration)
  รหัสผ่านอยู่ที่ `Seed:DemoPassword` ใน `backend/SenicPosSaaS.API/appsettings.Development.json`
- **Refresh token** อยู่ใน cookie `senic_refresh` (`HttpOnly; Secure; SameSite=Strict; Path=/api/auth`)
  ใช้ได้ครั้งเดียว ทุกครั้งที่ refresh จะออก token ใหม่และยกเลิกตัวเดิม
- **วันที่ใน `from` และ `to`** เป็นวันตามเวลาของร้าน กำหนดด้วย `Business:TimeZone` (ค่าเริ่มต้น `Asia/Bangkok`)
  ทั้งสองวันนับรวมในช่วง และ `salesByDay` ของ Dashboard จัดกลุ่มตามเวลาเดียวกัน
- **การขายถือว่าชำระแล้ว**: `POST /api/orders` สร้าง order สถานะ `Completed` ทันที Dashboard นับเฉพาะสถานะนี้
- **ลบลูกค้า** เป็นการปิดการใช้งาน (soft delete) order เดิมของลูกค้ายังอยู่ครบ
- **`PUT`** ทั้งของ inventory และ customers ข้าม field ที่ส่งเป็น `null` ของ customers ล้าง `email`, `phone` และ `address` ได้ด้วยการส่ง `""` (ดู §4)
- **การทำงานพร้อมกัน**: สต็อกและแต้มสะสมมีการตรวจเวอร์ชันของแถว ถ้าสองคำขอแก้พร้อมกัน ระบบอ่านข้อมูลใหม่แล้วลองอีกครั้ง จึงขายเกินสต็อก (ยกเว้นบิลออฟไลน์ §5) หรือแลกแต้มเกินยอดไม่ได้ การแก้ไขสินค้าที่ชนกับการขายคืน `409` ให้โหลดข้อมูลใหม่
- **ฐานข้อมูล**: รองรับ PostgreSQL เท่านั้น
- **`Jwt:Key`** ต้องตั้งเองนอก Development (เช่น environment variable `Jwt__Key`) ไม่เช่นนั้น API จะไม่ start
- **`Cors:AllowedOrigins`** ต้องใส่ origin ของ frontend เมื่อ frontend กับ API อยู่คนละ origin
- **`Push:PublicKey`, `Push:PrivateKey`, `Push:Subject`** ต้องตั้งเองนอก Development จึงจะใช้ push ได้ ถ้าไม่ตั้ง ระบบส่วนอื่นทำงานปกติและปุ่มแจ้งเตือนจะไม่แสดง

## 10. เรื่องที่ยังเปิดอยู่

ตรวจกับโค้ดเมื่อ 30 พฤศจิกายน 2026

1. **การเข้าดูร้านเพื่อช่วยเหลือทำแล้วแบบดูอย่างเดียว** (§2 "ทีมงานผู้ให้บริการเข้าดูร้าน") ปิดไว้เป็นค่าเริ่มต้น
   ที่ยังไม่มี: การแก้ไขข้อมูลแทนร้าน, การยกเลิกการเข้าดูก่อนหมดเวลา และการเข้าดูร้านที่ถูกระงับ
   เจ้าหน้าที่ห้ามขอรหัสผ่านของร้าน และห้ามใช้การกู้บัญชีเจ้าของร้าน (§2) แทน
2. **ใบเสร็จ PDF ไม่ใช่ใบกำกับภาษี** (§5) ระบบยังไม่ออกใบกำกับภาษี และ PDF ใช้ข้อมูลร้านตามการตั้งค่าปัจจุบัน ไม่ใช่ ณ เวลาที่ขาย
3. **List ที่ยังคืนทุกรายการเมื่อไม่ส่ง `page`:** inventory, low-stock, customers, orders, users และประวัติแต้มของลูกค้า (`/api/customers/{id}/loyalty`) แบ่งหน้าแล้วเมื่อส่ง `page`
   และยังคืน array ทั้งหมดเมื่อไม่ส่ง เพื่อแอปรุ่นเก่า (§1) หน้าจอผู้ใช้ของ frontend ยังอ่านแบบเดิม (จำนวนผู้ใช้ถูกจำกัดด้วยแพ็กเกจ)
4. **ตัวนับของการล็อกบัญชีและการจำกัดความถี่** อยู่ใน memory ของ API instance เดียว (§2)

ปิดแล้วจากรายการเดิม: สูตรภาษี (คิดหลังหักส่วนลด ตามการตั้งค่า VAT ของร้าน §5), การจัดการผู้ใช้และการเปลี่ยนรหัสผ่าน (§2)
และ endpoint ข้าม tenant ของ Subscriptions (ถูกลบแล้ว แทนด้วย integration API §7)

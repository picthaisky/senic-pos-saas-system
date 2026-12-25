# Senic POS

**ระบบขายหน้าร้าน (Point of Sale) แบบ SaaS สำหรับร้านค้าขนาดเล็กในประเทศไทย** — แคชเชียร์ขายผ่านเว็บแอปที่ติดตั้งเป็นแอป (PWA) และ **ขายต่อได้แม้เน็ตหลุด** ส่วนเจ้าของร้านจัดการสต็อก ลูกค้าและแต้มสะสม ผู้ใช้ และรายงานยอดขาย ข้อมูลของแต่ละร้านแยกจากกันในฐานข้อมูลเดียว (multi-tenant) โดยแพ็กเกจ ขีดจำกัด และสวิตช์ฟีเจอร์มาจาก [senic-tenants-platform](https://github.com/picthaisky/senic-tenants-platform)

![.NET](https://img.shields.io/badge/.NET-10-512BD4)
![React](https://img.shields.io/badge/React-19-61DAFB)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-316192)
![PWA](https://img.shields.io/badge/PWA-offline%20ready-5A0FC8)
![Tests](https://img.shields.io/badge/tests-~570-22C55E)

![สถาปัตยกรรม Senic POS](docs/images/pos-architecture.svg)

---

## สารบัญ

- [ภาพรวม](#ภาพรวม)
- [ฟีเจอร์](#ฟีเจอร์)
- [ขั้นตอนการทำงานหลัก](#ขั้นตอนการทำงานหลัก)
- [สถาปัตยกรรม](#สถาปัตยกรรม)
- [การเชื่อมต่อกับ Senic Platform](#การเชื่อมต่อกับ-senic-platform)
- [บทบาทและสิทธิ์](#บทบาทและสิทธิ์)
- [Tech stack](#tech-stack)
- [โครงสร้าง repository](#โครงสร้าง-repository)
- [เริ่มพัฒนาในเครื่อง](#เริ่มพัฒนาในเครื่อง)
- [การทดสอบ](#การทดสอบ)
- [Release และ Deploy](#release-และ-deploy)
- [ข้อจำกัดที่ทราบ](#ข้อจำกัดที่ทราบ)
- [เอกสารเพิ่มเติม](#เอกสารเพิ่มเติม)

---

## ภาพรวม

| หัวข้อ | รายละเอียด |
| --- | --- |
| **ผู้ใช้** | แคชเชียร์ (หน้าจอขาย), เจ้าของร้าน/ผู้จัดการ (สต็อก ลูกค้า ผู้ใช้ รายงาน ตั้งค่า), ผู้ดูรายงาน |
| **ขนาดระบบ** | API 18 controllers · 64 endpoints (12 ในนั้นเป็น integration API ของแพลตฟอร์ม) · หน้าเว็บ 10 เมนู |
| **เงินและภาษี** | เงินบาท · VAT 7% แบบไม่มี / รวมใน / แยกนอกราคา · เวลาธุรกิจ Asia/Bangkok |
| **ภาษา** | ไทย / อังกฤษ · ธีมสว่างและมืด |
| **การคิดค่าบริการ** | POS ไม่เก็บเงินร้านเอง — แพ็กเกจและการต่ออายุอยู่ที่ senic-tenants-platform (ตาราง `Subscription` เดิมเป็น legacy แบบอ่านอย่างเดียว) |

---

## ฟีเจอร์

| หมวด | สิ่งที่ทำได้ | โค้ดหลัก |
| --- | --- | --- |
| **ขายหน้าร้าน** | ค้นหา/สแกนบาร์โค้ด (เครื่องสแกนแบบคีย์บอร์ด) · ตะกร้า · เลือกลูกค้าและวิธีชำระ · บิลเป็น `Completed` ทันที · กันบิลซ้ำด้วย `clientOrderId` · ถ้ายอดไม่ตรงกับที่แคชเชียร์เห็นหรือสินค้าปิดการขายแล้ว ยังไม่บันทึกและให้ยืนยันยอดใหม่ (`expectedNetAmount` เฉพาะบิลออนไลน์) · ตรวจสต็อกพร้อม row version (xmin) และ retry | `OrderService.cs`, `frontend/src/features/pos/` |
| **ส่วนลดและ VAT** | ส่วนลดรายบรรทัดและท้ายบิล หักก่อนคิด VAT · เจ้าของร้านตั้งเพดานส่วนลดของแคชเชียร์ได้ (เริ่มที่ 100% คือไม่จำกัด) · โหมด VAT None / Inclusive / Exclusive · ปัดเศษครั้งเดียวต่อบิล (half away from zero) · โหมดและอัตราถูกบันทึกไว้กับบิล | `Domain/Common/OrderPricing.cs` |
| **ใบเสร็จ** | พิมพ์ผ่านเบราว์เซอร์ และ PDF ภาษาไทย (QuestPDF) ที่ `GET /api/orders/{id}/receipt` — ระบุชัดว่า *"เอกสารนี้ไม่ใช่ใบกำกับภาษี"* | `Infrastructure/Reports/ReceiptPdf.cs` |
| **ยกเลิกบิล** | Admin/Owner ยกเลิกได้ · หน้าจอบังคับกรอกเหตุผล (ไม่เกิน 200 ตัวอักษร) ซึ่งแสดงในบิลและ audit · คืนสต็อก คืนแต้มที่แลก และกลับรายการแต้มที่ได้ · เรียกซ้ำได้อย่างปลอดภัย · บันทึก audit | `OrderService.CancelOrderAsync` |
| **ขายออฟไลน์** | คิวบิลใน IndexedDB · ตัดสต็อกในเครื่อง · sync ตอนเปิดแอป ตอน login และตอนเน็ตกลับมา · บันทึกด้วยเวลา ผู้ขาย และราคาตอนขาย แม้สต็อกติดลบ · บิลที่ถูกปฏิเสธถูกทำเครื่องหมายให้คนตรวจ และ Admin/Owner ทิ้งได้พร้อมเหตุผลซึ่ง server เก็บบันทึก · ส่งออก CSV / สำรอง JSON ไปเครื่องอื่นได้ | `frontend/src/features/pos/offline/` |
| **แอปบนมือถือ (PWA)** | ติดตั้งจากเมนูผู้ใช้งานหรือหน้าเข้าสู่ระบบ พร้อมขั้นตอนของเครื่องที่ถืออยู่ (iPhone, Android, คอมพิวเตอร์ หรือเปิดจาก LINE) · ให้ส่งรายการขายที่ค้างก่อนติดตั้งบน iPhone · ตัวเลขบนไอคอนคือบิลที่รอส่ง · บันทึกไฟล์ในแอปบน iPhone ผ่านแผงแชร์ | `frontend/src/components/install/`, `frontend/src/lib/save-file.ts` |
| **หลายเครื่องขายพร้อมกัน** | ขายพร้อมกันหลายเครื่องได้อย่างปลอดภัย (row version + `clientOrderId`) | — |
| **สินค้าและสต็อก** | CRUD · หมวดหมู่ · สินค้าใกล้หมด · รูปสินค้า (≤ 2 MB, jpg/png/webp) พร้อมรูปเล็กสำหรับรายการ · นำเข้า CSV/xlsx พร้อม dry run ที่ไม่แตะสต็อก · ต้นทุนต่อหน่วยถูกบันทึกกับรายการขาย · API ไม่ส่งต้นทุนให้แคชเชียร์ | `InventoryController`, `ItemImportService` |
| **ลูกค้าและแต้ม** | CRUD (ลบแบบ soft) · ค้นหาเบอร์โทรได้ไม่ว่าจะพิมพ์ขีดหรือเว้นวรรค · ได้แต้มอัตโนมัติ (`BahtPerPoint`) · แลกแต้มเป็นส่วนลด (`PointValueBaht`) · ให้/แลกแต้มด้วยมือ · ประวัติใน `LoyaltyTransaction` | `CustomerService` |
| **รายงาน** | Dashboard (ยอดขาย จำนวนบิล ค่าเฉลี่ยต่อบิล สินค้าใกล้หมด ยอดรายวัน สินค้าขายดี) · รายงานขายตามวัน สินค้า หมวด แคชเชียร์ วิธีชำระ พร้อมต้นทุน กำไรขั้นต้น margin และส่วนลดที่แต่ละคนให้ · บอกบิลที่ส่งหลังวันขายและหลังสิ้นเดือน · แคชเชียร์เห็นยอดของตัวเองวันนี้ (เจ้าของร้านปิดได้) · ส่งออก xlsx (ตามแพ็กเกจ) | `DashboardService`, `SalesReportService` |
| **แจ้งเตือนสด** | SignalR `/hubs/notifications`: `OrderCreated` (ผู้ดูรายงาน), `LowStock` (ผู้จัดการ) · Web Push (VAPID, ตามแพ็กเกจ) | `API/Realtime/`, `API/Push/` |
| **ผู้ใช้** | CRUD · รีเซ็ต/เปลี่ยนรหัสผ่าน · กันลบ Owner คนสุดท้าย · เฉพาะ Admin จัดการ Admin · จำกัดที่นั่งด้วย `max_users` | `UsersController`, `UserService` |
| **Audit log** | บันทึกอัตโนมัติแบบเพิ่มอย่างเดียว: สต็อก การยกเลิก แต้ม ผู้ใช้ และคำสั่งจากแพลตฟอร์ม · หน้าอ่าน audit ตามแพ็กเกจ (`audit_log`) | `Infrastructure/Data/AuditTrail.cs` |
| **ตั้งค่าร้าน** | ชื่อ ที่อยู่ โทรศัพท์ เลขผู้เสียภาษี สาขา VAT กติกาแต้ม ท้ายใบเสร็จ · **รหัสร้าน** 8 ตัวอักษร (เช่น `K7RM-4WXC`) ใช้ตอน login | `ShopSettingsController`, `Domain/Common/LoginCode.cs` |
| **มาจากแพลตฟอร์ม** | แบนเนอร์ประกาศ · หน้าแพ็กเกจ (อ่านอย่างเดียว) · ลิงก์กู้บัญชีเจ้าของร้าน · support session แบบอ่านอย่างเดียว (ปิดไว้เป็นค่าเริ่มต้น) | `AnnouncementsController`, `OwnerRecoveryController`, `SupportSessionController` |

---

## ขั้นตอนการทำงานหลัก

![ขั้นตอนการขายของ Senic POS](docs/images/pos-sale-workflow.svg)

### 1. การขาย (ออนไลน์)

1. แคชเชียร์สแกนหรือค้นหาสินค้า ใส่ตะกร้า เลือกลูกค้า ส่วนลด และแต้มที่จะแลก
2. เว็บส่ง `POST /api/orders` พร้อม `clientOrderId` และยอดที่แคชเชียร์เห็น (`expectedNetAmount`)
3. ใน transaction เดียว เซิร์ฟเวอร์คิดราคาจากฐานข้อมูล (ไม่เชื่อราคาจากเครื่อง) ตรวจและตัดสต็อก หักส่วนลด แล้วคิด VAT จากนั้นแลกและให้แต้ม — ถ้ายอดไม่ตรงกับที่แคชเชียร์เห็น ไม่บันทึกอะไรและตอบ `sale_total_changed` พร้อมยอดใหม่ หน้าขายแสดงยอดเดิมกับยอดใหม่ให้ยืนยันอีกครั้ง
4. SignalR ส่ง `OrderCreated` และ `LowStock` เมื่อสินค้าข้ามจุดสั่งซื้อ
5. พิมพ์ใบเสร็จผ่านเบราว์เซอร์หรือ PDF

### 2. การขายออฟไลน์

1. ส่งบิลไม่ได้เพราะเครือข่าย → บิลเข้าคิวใน IndexedDB และตัดสต็อกในเครื่อง
2. `useOfflineSync` ส่งคิวจากเก่าสุดก่อนเมื่อกลับมาออนไลน์
3. บิลในคิวไม่มี `expectedNetAmount` จึงไม่ถูกปฏิเสธเพราะราคาเปลี่ยน แต่มี `offline` (เวลาขาย ผู้ขาย การตั้งค่า VAT และยอดที่จ่าย) กับราคาตอนขาย server บันทึกตามนั้นแม้สต็อกติดลบ และแจ้งในบิลเมื่อมีสิ่งที่ต้องตรวจ · ส่งซ้ำไม่เกิดบิลซ้ำเพราะ `clientOrderId` · บิลที่ถูกปฏิเสธถูกทำเครื่องหมายให้คนตรวจ
4. ย้ายคิวไปเครื่องอื่นได้ด้วยไฟล์สำรอง

### 3. ยกเลิกบิล

Admin หรือ Owner กรอกเหตุผลและสั่งยกเลิก → สถานะ `Cancelled` → คืนสต็อก คืนแต้มที่แลก กลับรายการแต้มที่ได้ → บันทึก audit

### 4. เปิดร้านใหม่จากแพลตฟอร์ม

1. แพลตฟอร์มเรียก `PUT /internal/platform/v1/tenants/{id}` พร้อมข้อมูลร้านและเจ้าของ → POS สร้าง tenant, รหัสร้าน, `ShopSettings` และผู้ใช้ Owner ใน transaction เดียว
2. แพลตฟอร์มเรียก `PUT …/entitlement` พร้อมเวอร์ชัน — รับเฉพาะเวอร์ชันที่สูงกว่าที่มีอยู่
3. เจ้าของร้าน login ด้วย **รหัสร้าน + อีเมล + รหัสผ่าน**

### 5. กู้บัญชีเจ้าของร้านและ support

- **กู้บัญชี:** แพลตฟอร์ม `POST owner-recovery` → ได้ลิงก์ใช้ครั้งเดียว อายุ 30 นาที ไปที่ `/auth/recovery`
- **Support:** ลิงก์อายุ 5 นาที เปิด session แบบอ่านอย่างเดียวได้ไม่เกิน 30 นาที (`SupportReadOnlyMiddleware`) และเปิดหน้าขายไม่ได้

---

## สถาปัตยกรรม

| ส่วน | Image | พอร์ต | หน้าที่ |
| --- | --- | --- | --- |
| **web** | `senic-pos-saas-system-web` (nginx 1.27) | `WEB_PORT` (ค่าเริ่มต้น 8080) → 80 · พอร์ตเดียวที่เปิดออกนอกเครื่อง | เสิร์ฟ SPA/PWA และส่งต่อ `/api`, `/hubs` (WebSocket), `/health` ไปที่ API · ตอบ 404 กับ `/internal/` |
| **api** | `senic-pos-saas-system-api` (.NET 10) | 8080 (ผ่าน nginx เท่านั้น) · **8081 integration API** ไม่เปิดออกนอก | REST, SignalR, Web Push, PDF, integration API ของแพลตฟอร์ม |
| **postgres** | `postgres:16-alpine` (`SenicPosDb`) | ไม่เปิด | ข้อมูลทั้งหมด |
| **backup / backup-before-deploy** | `postgres:16-alpine` | — | `pg_dump -Fc` ทุกวัน และก่อน deploy (API เริ่มหลัง dump สำเร็จเท่านั้น) |
| **backup-offsite** | `rclone/rclone:1.76` | — | คัดลอก backup ไป S3-compatible storage |

- **เครือข่าย:** API อยู่ในเครือข่ายภายในของ stack (`172.30.1.0/24`) และต่อกับเครือข่ายร่วม `senic-internal` (`172.30.0.0/24`) ภายใต้ชื่อ `senic-pos-api` เพื่อให้แพลตฟอร์มเรียกได้
- **ไฟล์:** รูปสินค้าอยู่ใน volume `uploads`
- **Multi-tenancy:** global query filter ตาม `CurrentTenantId` ที่อ่านจาก claim `tenantId` ใน JWT
- **ชั้นของโค้ด:** Clean Architecture แบบ services + repositories (`API → Application → Domain ← Infrastructure`)

**ข้อมูลหลัก** (15 migrations): `Tenant` (รหัสร้านไม่ซ้ำ) · `User` (ไม่ซ้ำต่อร้าน+อีเมล) · `RefreshToken` (เก็บ hash) · `Order` → `OrderItem` (ราคาและต้นทุน ณ ตอนขาย) · `InventoryItem` (SKU/บาร์โค้ดไม่ซ้ำต่อร้าน) · `Customer` → `LoyaltyTransaction` · `ShopSettings` · `TenantEntitlement` · `PlatformAnnouncement` · `AuditLog` · `PushSubscription` · `OwnerRecovery` · `SupportSession`

---

## การเชื่อมต่อกับ Senic Platform

แพลตฟอร์มเป็นฝ่ายเรียก POS เสมอ — POS ไม่เรียกแพลตฟอร์มระหว่างให้บริการ และไม่มี webhook ออก

| หัวข้อ | รายละเอียด |
| --- | --- |
| **Contract** | สำเนา `contracts/product-integration.v1.yaml` (ไฟล์เวอร์ชัน 1.3.0) · POS ประกาศ `contractVersion` **1.2** · ตรวจด้วย `node deploy/contract-check.mjs` |
| **ที่อยู่** | `/internal/platform/v1` บนพอร์ต **8081** เท่านั้น |
| **การตรวจสิทธิ์** (`API/Platform/PlatformGate.cs`) | IP ต้นทางต้องอยู่ใน `AllowedNetworks` · header `X-Platform-Key` ที่ SHA-256 ตรงกับ `KeyHashes` (มีได้ 2 ค่าเพื่อหมุนคีย์) · `X-Platform-Actor` ถูกบันทึกใน audit |
| **Endpoints (12)** | capabilities, legacy/plans, tenants (list/get/upsert), entitlement, usage, owners, owner-recovery, announcements (get/put/delete), impersonation |
| **ขีดจำกัด** | `max_users`, `max_products` |
| **ฟีเจอร์** | `reports_export`, `item_import`, `audit_log`, `push_notifications` |
| **การบังคับใช้** | POS เก็บสำเนาสิทธิ์ (`TenantEntitlement`) และตัดสินเอง — Trial, Active, PastDue ใช้งานได้จนถึง `BlockAfter` · บังคับใช้เมื่อ `PlatformIntegration:EnforceEntitlements=true` (**ค่าเริ่มต้น false**) · endpoint ที่จำกัดใช้ `[RequiresFeature]` |

---

## บทบาทและสิทธิ์

บทบาท: **Admin, Owner, Cashier, Viewer** (`API/Auth/JwtOptions.cs`)

| การกระทำ | Admin | Owner | Cashier | Viewer |
| --- | :-: | :-: | :-: | :-: |
| ขาย (POS), ดูยอดของตัวเองวันนี้ | ✅ | ✅ | ✅ | |
| ยกเลิกบิล, ทิ้งบิลออฟไลน์ที่ถูกปฏิเสธ | ✅ | ✅ | | |
| ดูบิล, Dashboard, รายงาน | ✅ | ✅ | | ✅ |
| เห็นต้นทุนสินค้า | ✅ | ✅ | | ✅ |
| แก้สต็อก, นำเข้าสินค้า, รูปสินค้า, สินค้าใกล้หมด | ✅ | ✅ | | |
| เพิ่มลูกค้า, ให้/แลกแต้ม | ✅ | ✅ | ✅ | |
| แก้/ลบลูกค้า | ✅ | ✅ | | |
| ผู้ใช้, audit log, ดูรหัสร้าน, ตั้งค่าร้าน | ✅ | ✅ | | |
| จัดการบัญชี Admin | ✅ | | | |

เมนูในเว็บ (`src/app/navigation.ts`): Admin/Owner เห็นทั้ง 10 หน้า · Cashier เห็นเฉพาะ POS · Viewer เห็น Dashboard, Orders, Reports · หน้า Audit แสดงเมื่อแพ็กเกจมี `audit_log` · support session เปิดหน้า POS ไม่ได้ รายละเอียดสิทธิ์ราย endpoint อยู่ใน [docs/API_REFERENCE.md](docs/API_REFERENCE.md)

---

## Tech stack

| ส่วน | เทคโนโลยี |
| --- | --- |
| Backend | .NET 10, ASP.NET Core, EF Core 10.0.15 + Npgsql 10.0.4, JwtBearer, Swashbuckle, Serilog, QuestPDF (ใบเสร็จไทย), ClosedXML (xlsx), SignalR, WebPush |
| Auth | JWT HS256 อายุ 15 นาที · refresh token ใช้ครั้งเดียว เก็บเป็น hash ใน cookie `senic_refresh` (HttpOnly, 7 วัน) · ล็อกหลังผิด 5 ครั้ง 15 นาที · จำกัด 60 คำขอ/นาที/IP |
| Frontend | React 19, TypeScript 5.9, Vite 7, Tailwind CSS 4, React Router 7, TanStack Query 5, Zustand 5, React Hook Form + Zod, i18next (th/en), lucide-react, axios |
| Offline / PWA | vite-plugin-pwa (Workbox, แจ้งอัปเดต, cache รูปสินค้า), IndexedDB ผ่าน `idb` |
| ฐานข้อมูล | PostgreSQL 16 |
| ทดสอบ | xUnit, FluentAssertions, Moq, Testcontainers.PostgreSql · Vitest, Testing Library, fake-indexeddb · Playwright |
| DevOps | Docker, Docker Compose, Portainer · Jenkins → Harbor · GitHub Actions → GHCR |

---

## โครงสร้าง repository

```text
senic-pos-saas-system/
├── backend/
│   ├── SenicPosSaaS.API/             # Controllers, auth, SignalR, push, integration API (:8081)
│   ├── SenicPosSaaS.Application/     # Services, DTOs, PlatformCatalog
│   ├── SenicPosSaaS.Domain/          # Entities, enums, OrderPricing, LoginCode
│   ├── SenicPosSaaS.Infrastructure/  # EF Core DbContext, repositories, migrations, PDF/xlsx
│   ├── SenicPosSaaS.Tests/           # Unit + API integration + PostgreSQL tests
│   ├── docker-compose.yml            # Stack สำหรับพัฒนาในเครื่อง
│   └── k8s/                          # Manifests (ยังไม่เคยลองบน cluster จริง)
├── frontend/
│   ├── src/app/                      # Router, navigation (เมนูและสิทธิ์), realtime
│   ├── src/features/                 # 16 ฟีเจอร์: auth, pos, inventory, customers, reports, ...
│   ├── src/components/ · src/lib/ · src/stores/ · src/mocks/ · src/i18n/
│   ├── e2e/                          # Playwright
│   └── nginx.conf.template, Dockerfile
├── contracts/                        # สำเนา contract ของแพลตฟอร์ม + ตัวตรวจ
├── deploy/                           # Production compose, stack.env.example, portainer.mjs, smoke/load/contract checks, jenkins/
├── docs/
│   ├── API_REFERENCE.md              # Contract ระหว่าง frontend–backend
│   ├── project/                      # 01–09: วิจัย แผน พิมพ์เขียว roadmap แผนปรับปรุง
│   ├── images/                       # ภาพประกอบ README (+ src/ สคริปต์สร้างภาพ)
│   └── prompts/
├── .github/workflows/                # ci.yml, deploy.yml, portainer-stack.yml
├── .claude/agents/                   # ผู้เชี่ยวชาญที่ช่วยตัดสินใจระหว่างพัฒนา
└── Jenkinsfile
```

---

## เริ่มพัฒนาในเครื่อง

### Frontend อย่างเดียว (ไม่ต้องมี backend)

```bash
cd frontend
npm install
npm run dev          # http://localhost:5173
```

ค่าเริ่มต้นเป็นโหมดจำลอง (`VITE_USE_MOCKS=true`) ที่ตอบ API จากข้อมูลตัวอย่างในเบราว์เซอร์ — login ด้วยรหัสร้าน อีเมล และรหัสผ่านใดก็ได้ (อย่างน้อย 6 ตัวอักษร) ดู [frontend/README.md](frontend/README.md)

### ทั้งระบบด้วย Docker

```bash
cd backend
docker-compose up --build
# Web: http://localhost:8080 · API + Swagger: http://localhost:5000/swagger · PostgreSQL: 5432
```

### รัน backend และ frontend แยกกัน

```bash
cd backend
dotnet run --project SenicPosSaaS.API      # http://localhost:5247 (https 7103)

cd frontend
# ใน .env.development: VITE_USE_MOCKS=false, VITE_PROXY_TARGET=http://localhost:5247
npm run dev
```

ใน Development backend จะ migrate และสร้างข้อมูลตัวอย่างให้: ผู้ใช้ `admin|owner|cashier|viewer@demo.test` และรหัสร้าน `DEMO-SHOP` (วิธี login อยู่ใน [backend/README.md](backend/README.md))

### ตัวแปรที่ใช้บ่อย (ชื่อเท่านั้น)

| กลุ่ม | ตัวแปร |
| --- | --- |
| ฐานข้อมูลและ auth | `ConnectionStrings__PostgreSQL`, `Jwt__Key` (≥ 32 ตัวอักษร, บังคับ), `Database__MigrateOnStartup` |
| ร้านแรก | `Bootstrap__TenantId`, `Bootstrap__OwnerEmail`, `Bootstrap__OwnerPassword` |
| เว็บ | `Cors__AllowedOrigins`, `ForwardedHeaders__*`, `Business__TimeZone`, `Storage__Path` |
| แพลตฟอร์ม | `PlatformIntegration__InternalPort`, `PlatformIntegration__AllowedNetworks__N`, `PlatformIntegration__KeyHashes__N`, `PlatformIntegration__EnforceEntitlements` |
| อื่น ๆ | `OwnerRecovery__PublicUrl`, `SupportAccess__Enabled`, `Push__PublicKey/PrivateKey/Subject` |
| Frontend | `VITE_API_URL`, `VITE_PROXY_TARGET`, `VITE_USE_MOCKS` |

ตัวแปรทั้งหมดของ production stack อยู่ใน [deploy/stack.env.example](deploy/stack.env.example)

---

## การทดสอบ

| ชุด | คำสั่ง | ขนาดโดยประมาณ |
| --- | --- | --- |
| Backend | `cd backend && dotnet test` | ~911 tests (InMemory API + PostgreSQL ผ่าน Testcontainers หรือ `SENIC_TEST_POSTGRES`) |
| Frontend unit | `cd frontend && npm test` | ~558 tests ใน 57 ไฟล์ |
| E2E กับ stack จริง | `cd frontend && npm run e2e` | 21 Playwright tests |
| E2E กับ API จำลอง | `cd frontend && npm run e2e:mock` | 32 Playwright tests |
| คุณภาพโค้ด | `npm run lint` (oxlint) · `npm run format:check` · `npm run check:bundle` · `npm run check:pwa` | — |
| ไฟล์ deploy | `node --test deploy/*.test.mjs` | — |
| Contract | `node deploy/contract-check.mjs` | ตรวจคำตอบจริงกับ contract ของแพลตฟอร์ม |

---

## Release และ Deploy

![เส้นทาง release ของ Senic POS](docs/images/pos-release-pipeline.svg)

มีสองเส้นทาง และ **ใช้ deploy ได้ทีละทางเท่านั้น** (รายละเอียดใน [deploy/README.md](deploy/README.md) หัวข้อ *Release ด้วย Jenkins*)

### Jenkins (`Jenkinsfile`: GitHub → Jenkins → Harbor → Portainer)

1. Prepare — กำหนด release และ tag `sha-<12>`
2. ตรวจไฟล์ deploy (node tests)
3. Backend — `dotnet test` กับ PostgreSQL 16 ชั่วคราว
4. Frontend — `npm ci`, lint, format check, test, build, bundle check
5. สร้าง images (api, web) และสแกนด้วย Trivy (เลือกได้ด้วย `SCAN_IMAGES`)
6. Publish ขึ้น Harbor (เฉพาะ `main`)
7. **อนุมัติด้วยมือ** (รอได้ไม่เกิน 4 ชั่วโมง)
8. Deploy ด้วย `deploy/portainer.mjs deploy` แล้วรอจน `/health` ตอบเวอร์ชันใหม่

Jenkins ไม่รัน contract check และ e2e ของทั้ง stack — GitHub Actions รันให้

### GitHub Actions

| Workflow | เมื่อไร | ทำอะไร |
| --- | --- | --- |
| `ci.yml` | ทุก pull request | backend tests, frontend checks, contract, ไฟล์ deploy, e2e ทั้ง stack ด้วย Playwright |
| `deploy.yml` | push เข้า `main` | CI → images ขึ้น GHCR (`sha-…` และ `latest`) → Portainer redeploy → รอ `/health` → smoke test |
| `portainer-stack.yml` | กดรันเอง | สร้าง stack ครั้งแรก |

### Production stack

`deploy/docker-compose.yml`: postgres → backup-before-deploy → api (migrate ตอนเริ่ม, instance เดียว) → web พร้อม backup รายวันและ offsite

---

## ข้อจำกัดที่ทราบ

- **ยังไม่มี:** กะ/ลิ้นชักเงินสด, คืนสินค้าหรือคืนเงินบางส่วน (`Refunded` มีแค่ใน enum), หลายสาขา (`ShopSettings.Branch` เป็นแค่ป้ายสาขา VAT), PromptPay/QR หรือ payment gateway, การบันทึกเงินที่รับและเงินทอน (คิดให้บนหน้าจอเท่านั้น), เครื่องพิมพ์ ESC/POS/ลิ้นชัก, สแกนบาร์โค้ดด้วยกล้อง, ฟีเจอร์ร้านอาหาร, ใบกำกับภาษี — อยู่ในกลุ่ม "เติบโต" ของ [roadmap](docs/project/05-modules-capabilities-and-roadmap.md)
- **API ต้องรัน instance เดียว:** SignalR groups, คิว push และตัวนับ lockout อยู่ในหน่วยความจำ (ยังไม่มี Redis backplane)
- **การบังคับใช้สิทธิ์จากแพลตฟอร์มปิดไว้เป็นค่าเริ่มต้น**
- PDF ใบเสร็จใช้ข้อมูลร้าน ณ ตอนพิมพ์ ไม่ใช่ ณ ตอนขาย
- ข้อความ validation รายช่องจากเซิร์ฟเวอร์เป็นภาษาอังกฤษและไม่มีรหัส (หน้าจอตรวจช่องเหล่านี้ก่อนส่ง) · `/api/users` และ `/api/inventory/low-stock` แบ่งหน้าได้เมื่อส่ง `page` แต่ถ้าไม่ส่งยังตอบเป็นรายการทั้งหมดเพื่อให้ client เก่าทำงานต่อได้
- เรื่องภาษีของบิลที่มาถึงหลังยื่น ภ.พ.30, บิล ฿0.00 และการยกเลิกข้ามเดือน รอผู้ทำบัญชี ([รายการคำถาม](docs/project/10-ux-ui-modernization-plan.md#161-คำถามที่รอผู้ทำบัญชี))
- ไม่มีรายงานความเคลื่อนไหวสต็อก (มีเพียง audit log)
- เมื่อ 16 เครื่องขายสินค้าเดียวกันพร้อมกัน มีบิลถูกปฏิเสธ `sale_busy` ราว 4–8% ([แผนปรับปรุง](docs/project/09-improvement-plan.md))

---

## เอกสารเพิ่มเติม

| เอกสาร | เนื้อหา |
| --- | --- |
| [docs/API_REFERENCE.md](docs/API_REFERENCE.md) | Endpoints, สิทธิ์, รูปแบบ request/response, ประเด็นเปิด |
| [docs/project/](docs/project/README.md) | งานวิจัย แผนแม่บท พิมพ์เขียว roadmap และแผนปรับปรุง |
| [frontend/README.md](frontend/README.md) | Setup, โหมดจำลอง, พฤติกรรมออฟไลน์, ข้อตกลงของโค้ด |
| [docs/mobile-guide.th.md](docs/mobile-guide.th.md) | คู่มือสำหรับร้าน: ติดตั้งและใช้ Senic POS บนมือถือและแท็บเล็ต |
| [backend/README.md](backend/README.md) | Setup, การ login, การตั้งค่า |
| [deploy/README.md](deploy/README.md) | Production stack, GitHub Actions, Jenkins, backup และการย้อนกลับ |
| [docs/jenkins-guide.th.md](docs/jenkins-guide.th.md) | คู่มือ Jenkins: ตั้ง job, Harbor และ Portainer, เปิด deploy, ขึ้น release, ย้อนกลับ, แก้ปัญหา |
| [contracts/](contracts/) | Contract กับ senic-tenants-platform |
| [docs/images/src/](docs/images/src/) | สคริปต์สร้างภาพใน README (`python docs/images/src/build_diagrams.py`) |

> เอกสารใน `backend/` บางฉบับ (`ARCHITECTURE.md`, `DATABASE_SCHEMA.md`, `API_EXAMPLES.md`, `QUICKSTART.md`) เขียนก่อนระบบปัจจุบันและถูกระบุว่าล้าสมัยในแผนปรับปรุง (A4) — ระบบใช้ PostgreSQL เท่านั้น ไม่รองรับ SQL Server

---

## การมีส่วนร่วม

1. แตก branch จาก `main` และเปิด pull request
2. Frontend: ทำตาม `frontend/README.md` แล้วรัน `npm run lint`, `npm run format`, `npm test`
3. Backend: รัน `dotnet test`
4. แก้ `docs/API_REFERENCE.md` พร้อมกับทุกการเปลี่ยน endpoint และเพิ่ม test ให้ฟีเจอร์ใหม่

ติดต่อและแจ้งปัญหา: [GitHub Issues](https://github.com/picthaisky/senic-pos-saas-system/issues) · ผู้ดูแลโครงการ: **picthaisky** · License: ดูไฟล์ [LICENSE](LICENSE)

# 5. แนวทางพัฒนาโมดูล ความสามารถของระบบ และ Future Enhancements

## 1. แผนที่โมดูล

| โมดูล | Backend | Frontend | สถานะ |
| --- | --- | --- | --- |
| Authentication | `AuthController`, `AuthService` | `features/auth`, `stores/auth`, `lib/api` | ใช้ได้ |
| POS | `OrdersController`, `OrderService` | `features/pos` | ใช้ได้ |
| Offline | – (อาศัย `clientOrderId`) | `features/pos/offline` | ใช้ได้ |
| Inventory | `InventoryController`, `InventoryItemService` | `features/inventory` | ใช้ได้ |
| Customers และ Loyalty | `CustomersController`, `CustomerService` | `features/customers` | ใช้ได้ |
| Dashboard | `DashboardController`, `DashboardService` | `features/dashboard` | ใช้ได้ |
| Real-time | `NotificationsHub`, `RealtimeNotifier` | `app/realtime.ts` | ใช้ได้ |
| Push | `PushController`, `PushSubscriptionService`, `WebPushSender` | `lib/push.ts`, `public/push-sw.js` | ใช้ได้ ยังไม่เคยทดสอบบนอุปกรณ์จริง |
| Subscriptions | `SubscriptionsController`, `EntitlementService` | `features/subscription` (อ่านอย่างเดียว) | ใช้ได้ การบังคับใช้ปิดไว้เป็นค่าเริ่มต้น |
| เชื่อมต่อ platform | `PlatformIntegrationController`, `PlatformGateMiddleware`, `PlatformTenantService` | – | มี integration API ครบ impersonation เป็นแบบดูอย่างเดียวและปิดไว้เป็นค่าเริ่มต้น |
| กู้บัญชีเจ้าของร้าน | `OwnerRecoveryController`, `OwnerRecoveryService` | `features/auth/pages/RecoveryPage.tsx` | ใช้ได้เมื่อตั้ง `PUBLIC_URL` และ platform เป็นผู้ขอลิงก์ |
| User management | `UsersController`, `UserService` | `features/users` | ใช้ได้ |
| ประวัติการขายและการยกเลิกบิล | `OrdersController`, `OrderService` | `features/orders` | ใช้ได้ |
| Reports | `ReportsController`, `SalesReportService`, `SalesReportWorkbook` | `features/reports` | ใช้ได้ ดาวน์โหลด `.xlsx` ต้องมีความสามารถ `reports_export` ในแพ็กเกจ |
| Receipts | `GET /api/orders/{id}/receipt`, `ReceiptPdf` | `features/receipt` | ใช้ได้ พิมพ์จากเบราว์เซอร์และบันทึกเป็น PDF ไม่ใช่ใบกำกับภาษี |
| Payments | ยังไม่มี (บันทึกเฉพาะวิธีชำระ) | ยังไม่มี | ยังไม่มีการรับหรือตรวจเงินผ่านระบบ |

## 2. ความสามารถของระบบตามผู้ใช้

### แคชเชียร์

- Login แล้วเข้าหน้าขายทันที
- ค้นหาสินค้าด้วยชื่อหรือ SKU และสแกนบาร์โค้ด
- เพิ่ม ลด และลบสินค้าในตะกร้า โดยจำนวนไม่เกินสต็อก
- เลือกลูกค้าหรือขายให้ลูกค้าทั่วไป และเลือกวิธีชำระเงิน 5 แบบ
- ให้ส่วนลดรายสินค้าและท้ายบิล ไม่เกินเพดานที่เจ้าของร้านตั้ง และใช้แต้มของลูกค้าเป็นส่วนลด (แต้มใช้ได้เฉพาะตอนออนไลน์)
- พิมพ์ใบเสร็จทันทีหลังขาย
- ขายต่อได้เมื่อเน็ตหลุด และเห็นจำนวนบิลที่รอส่ง บิลใช้เวลาและราคาตอนขาย
- ดูยอดและบิลที่ตัวเองขายวันนี้ที่เมนูผู้ใช้ เมื่อเจ้าของร้านเปิดไว้
- เพิ่มลูกค้าใหม่ และเพิ่มหรือแลกแต้ม (ผ่าน API; หน้าจอลูกค้าเปิดให้เฉพาะ Admin และ Owner)

### เจ้าของร้านและผู้ดูแล

- ทุกอย่างที่แคชเชียร์ทำได้
- จัดการสินค้า: เพิ่ม แก้ไข ลบ กรองตามหมวดหมู่และสินค้าใกล้หมด เรียงลำดับ ส่งออก CSV
- จัดการลูกค้า: รายชื่อ แต้ม ประวัติแต้ม ลบ ส่งออก CSV
- ดู dashboard: ยอดขาย จำนวนบิล ยอดเฉลี่ยต่อบิล สินค้าใกล้หมด กราฟยอดขายรายวัน สินค้าขายดี
- ได้รับแจ้งเตือนสินค้าใกล้หมดทั้งในแอปและ push
- ทิ้งบิลออฟไลน์ที่ระบบไม่รับโดยกรอกเหตุผล (ต้องออนไลน์) และดูรายการที่ทิ้งได้ที่หน้า "ประวัติการขาย"
- ตั้งเพดานส่วนลดของแคชเชียร์ และเปิดหรือปิดการดูยอดของตัวเอง ที่หน้า "ตั้งค่าร้าน"
- เห็นสินค้าที่สต็อกติดลบและต้องนับ จากแดชบอร์ด
- ดูประวัติการขาย ยกเลิกบิล พิมพ์ใบเสร็จซ้ำ และบันทึกใบเสร็จเป็น PDF ที่หน้า "ประวัติการขาย"
- ดูรายงานยอดขายตามวัน สินค้า หมวดหมู่ พนักงาน และวิธีชำระเงิน พร้อมส่วนลดที่แต่ละคนให้ และบิลที่ส่งหลังวันขายหรือหลังสิ้นเดือน และดาวน์โหลดเป็น `.xlsx`

### ผู้ดูรายงาน

- ดู dashboard ประวัติการขาย และรายงาน แต่ขายและยกเลิกบิลไม่ได้

### ทุกบทบาท

- เปลี่ยนภาษาไทย/อังกฤษ และโหมดสว่าง/มืด
- ติดตั้งเป็นแอปบนเบราว์เซอร์ที่รองรับ
- ได้รับแจ้งเมื่อมีเวอร์ชันใหม่ โดยแอปไม่ reload เองระหว่างใช้งาน

### ความสามารถที่มีใน API แต่ยังไม่มีหน้าจอ

รายการสินค้าใกล้หมดแยก endpoint (`GET /api/inventory/low-stock`) หน้าจอใช้ตัวกรองของรายการสินค้าแทน

## 3. แนวทางพัฒนาโมดูลใหม่

ลำดับนี้ใช้กับทุกโมดูล เพื่อให้สองฝั่งตรงกันตั้งแต่ต้น

### ขั้นที่ 1: สัญญา API ก่อน

เพิ่ม endpoint, บทบาท, รูปแบบ request/response และ status code ลงใน [docs/API_REFERENCE.md](../API_REFERENCE.md)
ถ้ามีกติกาทางธุรกิจใหม่ ให้เพิ่มในหัวข้อ B2 ของ [ข้อกำหนดทางเทคนิค](04-technical-design-and-specifications.md)

### ขั้นที่ 2: Backend

1. **Domain:** entity สืบทอดจาก `TenantEntity` ถ้าเป็นข้อมูลของร้าน
2. **Infrastructure:** เพิ่ม `DbSet`, การตั้งค่า entity และ **query filter ของร้าน** ใน `ApplicationDbContext` แล้วสร้าง migration
3. **Application:** DTO พร้อม validation, interface และ service; ใช้ `ConflictException` และ `NotFoundException` สำหรับกรณีขัดกติกา
4. **API:** controller สืบทอดจาก `TenantControllerBase`, กำหนด `[Authorize(Roles = ...)]`, ลงทะเบียน service ใน `Program.cs`
5. **Test:** integration test ใน `SenicPosSaaS.Tests/Api` ต้องมีอย่างน้อย: กรณีปกติ, ร้านอื่นเข้าถึงไม่ได้, บทบาทที่ไม่มีสิทธิ์ได้ 403

ข้อห้าม: รับ `tenantId` จาก URL หรือ body, เรียก `IgnoreQueryFilters` โดยไม่กรองร้านเอง

### ขั้นที่ 3: Frontend

1. สร้าง `src/features/<ชื่อ>/` พร้อม `types.ts`, `api.ts`, `pages/`, `components/`
2. เพิ่มหน้าใน `src/app/navigation.ts` พร้อมบทบาท และ loader ใน `src/app/router.tsx`
3. เพิ่ม key ใน `th.json` และ `en.json`
4. เพิ่ม route ใน API จำลอง (`src/mocks/mock-data.ts`) ให้ตรงสัญญา
5. Test ระดับหน้าจอใน `features.test.tsx` หรือไฟล์ของฟีเจอร์

ข้อห้าม: เรียก `axios` หรือ `fetch` โดยตรง, ใช้สีจาก palette ตรง ๆ, เขียนข้อความบนหน้าจอลงในโค้ด, ใช้ `enum` ของ TypeScript

### ขั้นที่ 4: ตรวจและส่งมอบ

- `dotnet test`, `npm test`, `npm run lint`, `npm run format:check`, `npm run build` ผ่าน
- เปิดหน้าจอจริงในเบราว์เซอร์ทั้งโหมดสว่างและมืด และบนจอขนาดมือถือ
- อัปเดต README ที่เกี่ยวข้อง

## 4. Future Enhancements

จัดกลุ่มตาม milestone ใน [แผนแม่บท](02-master-plan.md) ลำดับภายในกลุ่มเป็นข้อเสนอ และกลุ่ม "เติบโต" ควรจัดใหม่หลังมีข้อมูลจากผู้ใช้จริง

### พร้อมใช้งานจริง

| รายการ | โมดูลที่กระทบ | ความซับซ้อน |
| --- | --- | --- |
| จัดการผู้ใช้และเปลี่ยนรหัสผ่าน | Authentication, โมดูลใหม่ Users | กลาง |
| จำกัดจำนวนครั้งที่ login ผิด | Authentication | ต่ำ |
| ป้องกันการตัดสต็อกผิดเมื่อขายพร้อมกัน | POS, Inventory | กลาง |
| สำรองข้อมูลอัตโนมัติ | Deploy | ต่ำ |
| เฝ้าระวังและแจ้งเตือนระบบล่ม | Deploy | ต่ำ |
| ลบ refresh token ที่หมดอายุ | Authentication | ต่ำ |
| End-to-end test ในเบราว์เซอร์และ test กับ PostgreSQL ใน CI | Test | กลาง |

### ธุรกิจครบวงจร

| รายการ | โมดูลที่กระทบ | ความซับซ้อน |
| --- | --- | --- |
| หน้าประวัติบิลและการยกเลิก (**เสร็จแล้ว**) | POS | – |
| ใบเสร็จ: พิมพ์และ PDF (**เสร็จแล้ว**) | POS | – |
| ส่วนลดรายสินค้าและท้ายบิล (**เสร็จแล้ว** รวมเพดานส่วนลดของแคชเชียร์) | POS | – |
| แต้มสะสมอัตโนมัติจากการขาย (**เสร็จแล้ว**) | POS, Customers | – |
| รายงานและส่งออก `.xlsx` (**เสร็จแล้ว**) | Reports | – |
| รูปสินค้า | Inventory | กลาง ต้องมีที่เก็บไฟล์ |
| นำเข้าสินค้าจากไฟล์ | Inventory | กลาง |
| ประวัติการปรับสต็อกและ audit trail | Inventory, ทุกโมดูล | กลาง |
| แบ่งหน้าที่ server | Inventory, Customers, POS | กลาง กระทบสัญญา API |
| แจ้งเตือนจากการแก้สต็อกเองและการยกเลิกบิล | Real-time | ต่ำ |
| หน้าจอ subscription ของร้าน (**เสร็จแล้ว** ดูอย่างเดียว) | Subscriptions | ต่ำ |
| ข้อความ error จาก server เป็นภาษาของผู้ใช้ | ทุกโมดูล | กลาง |

### ขยายขนาดและ SaaS

| รายการ | โมดูลที่กระทบ | ความซับซ้อน |
| --- | --- | --- |
| ผู้ดูแลแพลตฟอร์ม, การสมัครใช้งานเอง และการเก็บค่าบริการ: อยู่ใน senic-tenants-platform (repo แยก) ไม่ใช่โมดูลของ POS ยังต้องเปิดใช้ | integration API | สูง |
| Login โดยไม่ใช้ UUID (**เสร็จแล้ว:** รหัสร้าน) | Authentication | – |
| กู้บัญชีเจ้าของร้าน (**เสร็จใน POS** รอ platform และกติกาของผู้ให้บริการ) | Authentication, integration API | กลาง |
| เปิดใช้การบังคับ subscription (โค้ดมีแล้ว ปิดไว้) | Subscriptions | กลาง |
| เข้าดูร้านเพื่อช่วยเหลือ (impersonation): ทำแล้วแบบดูอย่างเดียว ปิดไว้เป็นค่าเริ่มต้น (`SUPPORT_ACCESS_ENABLED`) ที่ยังไม่มีคือการแก้ไขแทนร้านและการยกเลิกก่อนหมดเวลา | Authentication, integration API | ต่ำ |
| รองรับ API หลาย instance | Real-time, Push, Deploy | กลาง |
| Observability | ทุกโมดูล | กลาง |

### เติบโต

หลายสาขาต่อร้าน, รับชำระเงินจากลูกค้าผ่าน QR และบัตร, เชื่อมเครื่องพิมพ์ใบเสร็จและลิ้นชักเงิน, สแกนบาร์โค้ดด้วยกล้อง,
ฟีเจอร์ร้านอาหาร (โต๊ะ, ครัว), ออฟไลน์สำหรับหน้าจออื่น, API สำหรับระบบภายนอก, การพยากรณ์สต็อก

## 5. เกณฑ์เลือกงานถัดไป

เมื่อต้องเลือกระหว่างหลายรายการ ให้ถามตามลำดับ:

1. ถ้าไม่ทำ ร้านจะเสียข้อมูลหรือเงินผิดหรือไม่ ถ้าใช่ ทำก่อน
2. มีการตัดสินใจเชิงธุรกิจค้างอยู่หรือไม่ ถ้ามี ให้ปิดการตัดสินใจก่อนเริ่ม
3. API มีอยู่แล้วหรือไม่ รายการที่เหลือแค่หน้าจอให้ผลเร็วที่สุด
4. เปลี่ยนสัญญา API หรือไม่ ถ้าใช่ ให้รวมกับงานอื่นที่เปลี่ยนส่วนเดียวกัน

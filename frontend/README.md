# Senic POS – Frontend

React 19 + TypeScript 5.9 + Vite 7 + Tailwind CSS 4 + vite-plugin-pwa

## เริ่มใช้งาน

```bash
npm install
npm run dev        # http://localhost:5173
```

Dev server ส่งต่อ `/api` และ `/hubs` ไปที่ backend ตามค่า `VITE_PROXY_TARGET` ใน `.env.development`

| รัน backend ด้วย   | ค่า `VITE_PROXY_TARGET`  |
| ---------------- | ----------------------- |
| `docker-compose` | `http://localhost:5000` |
| `dotnet run`     | `http://localhost:5247` |

## คำสั่ง

| คำสั่ง                     | ทำอะไร                                                   |
| ------------------------ | -------------------------------------------------------- |
| `npm run dev`            | Dev server พร้อม HMR                                      |
| `npm run build`          | Type-check แล้ว build ลง `dist/` พร้อม service worker      |
| `npm run check:bundle`   | ตรวจขนาดไฟล์หลัง build (ดูหัวข้อ "งบขนาดไฟล์")                 |
| `npm run check:pwa`      | ตรวจหลัง build ว่าติดตั้งแอปได้ (ดูหัวข้อ "แอปที่ติดตั้งได้")           |
| `npm run preview`        | เปิด `dist/` เพื่อทดสอบ PWA                                 |
| `npm test`               | Vitest + React Testing Library                           |
| `npm run e2e:mock`       | Playwright กับ API จำลอง เปิดและปิด dev server เอง          |
| `npm run e2e`            | Playwright กับ stack จริง                                  |
| `npm run lint`           | oxlint และ `check:contrast`                              |
| `npm run check:contrast` | ตรวจคอนทราสต์ของคู่สีใน `src/styles/index.css` ทั้งธีมสว่างและมืด |
| `npm run format`         | Prettier                                                 |

## งบขนาดไฟล์

`scripts/check-bundle.mjs` ทำให้ CI ไม่ผ่านเมื่อเกินงบ: ไฟล์เริ่มต้น 150 kB, JavaScript รวม 1,450 kB, CSS 45 kB และฟอนต์ 80 kB
ถ้าเกิน ให้ลดขนาดก่อน ไม่ใช่เพิ่มงบ

- `en.json` เป็นไฟล์แยกที่โหลดเมื่อเลือกภาษาอังกฤษ ส่วน `th.json` อยู่ในไฟล์เริ่มต้น
- คำไทยของหน้าสินค้า ผู้ใช้ และตั้งค่าร้าน (หมวด `import`, `users`, `settings`) อยู่ใน `th-office.json` โหลดพร้อมหน้านั้นผ่าน `office()` ใน `src/app/router.tsx` หน้าอื่นห้ามใช้คำในหมวดเหล่านี้
- กราฟยอดขาย (`features/dashboard/components/SalesChart.tsx`) เขียนด้วย HTML และ CSS ไม่ใช้ library
- Tailwind อ่านเฉพาะโค้ดของแอป ไม่อ่าน test และ mock (ดู `@source` ใน `src/styles/index.css`)

## ใช้กับ backend จริง หรือโหมดจำลอง (mock)

`.env.development` ตั้ง `VITE_USE_MOCKS=true` ไว้ เพื่อให้เปิดหน้าจอได้โดยไม่ต้องรัน backend
โดย `src/mocks/` จะตอบทุก endpoint ใน contract จากข้อมูลตัวอย่างใน memory

**โหมดจำลอง** (`VITE_USE_MOCKS=true`)

- Login ด้วยรหัสร้าน อีเมล และรหัสผ่านใดก็ได้ (รหัสผ่านอย่างน้อย 6 ตัวอักษร)
- ขึ้นต้นอีเมลด้วย `admin@`, `cashier@` หรือ `viewer@` เพื่อทดสอบแต่ละ role อีเมลอื่นได้ role Owner
- ข้อมูลที่เพิ่ม แก้ หรือขาย จะหายเมื่อ reload หน้า และ mock ไม่ตรวจ role ฝั่ง API

**Backend จริง** (`VITE_USE_MOCKS=false`)

1. รัน backend ตาม `../backend/README.md` (ต้องมี PostgreSQL)
2. ตั้ง `VITE_USE_MOCKS=false` และ `VITE_PROXY_TARGET` ให้ตรงกับ port ของ backend แล้วรัน `npm run dev` ใหม่
3. Login ด้วยรหัสร้าน `11111111-1111-1111-1111-111111111111` และผู้ใช้ทดสอบ เช่น `owner@demo.test`
   รหัสผ่านอยู่ที่ `Seed:DemoPassword` ใน `../backend/SenicPosSaaS.API/appsettings.Development.json`

โหมดจำลองไม่ถูกรวมใน production build

## การทำงานแบบออฟไลน์

หน้า POS ขายต่อได้เมื่อเน็ตหลุดหรือเซิร์ฟเวอร์ล่ม ส่วนหน้าอื่นต้องออนไลน์

- **รายการสินค้า**: ทุกครั้งที่เปิดหน้า POS และเมื่อเน็ตกลับมา แอปจะดาวน์โหลดสินค้าที่เปิดขายเก็บไว้ในเครื่อง
  (IndexedDB) ตอนออฟไลน์การค้นหาและสแกนบาร์โค้ดจะใช้ข้อมูลชุดนี้ จำนวนคงเหลือจึงอาจไม่เป็นปัจจุบัน
- **บิลที่ขายตอนออฟไลน์**: ถูกเก็บเป็นคิวในเครื่อง และส่งให้อัตโนมัติเมื่อกลับมาออนไลน์ ดูคิวได้จากปุ่มบนแถบด้านบน
  แต่ละบิลมี `clientOrderId` เซิร์ฟเวอร์จึงไม่บันทึกซ้ำแม้ส่งหลายครั้ง
- **สิ่งที่ส่งไปกับบิล**: เวลาขาย ผู้ขาย การตั้งค่า VAT ยอดที่ลูกค้าจ่าย และราคาตอนขาย (`offline`, `items[].unitPrice`)
  server บันทึกตามนั้นแม้สต็อกติดลบหรือราคาเปลี่ยนแล้ว สองช่องนี้ไม่บังคับ รูปแบบของคิวถูกตรึงไว้ ดูคำอธิบายใน `offline/db.ts`
- **บิลที่เซิร์ฟเวอร์ไม่รับ** (เช่น สินค้าถูกลบ): ค้างในคิวพร้อมเหตุผล ต้องมีคนกดลองใหม่ หรือให้ Admin/Owner ทิ้งพร้อมเหตุผล
  การทิ้งต้องออนไลน์ เพราะ server ต้องบันทึกก่อนเครื่องจึงลบ
  ระบบไม่ส่งซ้ำให้อัตโนมัติ
- **การ login**: ถ้าเปิดแอปตอนติดต่อเซิร์ฟเวอร์ไม่ได้ แอปจะใช้ข้อมูลผู้ใช้คนล่าสุดของเครื่องนี้ต่อ (ไม่มี token)
  เพื่อให้ขายต่อได้ การ login ครั้งแรกและการออกจากระบบแล้วเข้าใหม่ต้องออนไลน์
- **อัปเดตเวอร์ชัน**: เมื่อมีเวอร์ชันใหม่จะมีแถบแจ้งให้กด "อัปเดตตอนนี้" แอปไม่ reload เองระหว่างขาย

ทดสอบได้ในโหมด mock: เปิด DevTools → Network → Offline แล้วลองขายในหน้า POS
ส่วน service worker (เปิดแอปได้โดยไม่มีเน็ต) ต้องทดสอบด้วย `npm run build && npm run preview`

## แอปที่ติดตั้งได้

คู่มือสำหรับร้านคือ `../docs/mobile-guide.th.md` แผนและสิ่งที่ต้องลองบนเครื่องจริงอยู่ในหัวข้อ 20 ของ `../docs/project/10-ux-ui-modernization-plan.md`

- **ปุ่มติดตั้ง**: `src/components/install/` ฟังเหตุการณ์ของเบราว์เซอร์ตั้งแต่เปิดหน้า และแสดงขั้นตอนตามเครื่องจาก `guide.json`
  ไฟล์นี้กับ `scripts/check-pwa.mjs` ต้องเหมือนกันทุกไบต์ใน Senic ทั้ง 4 ระบบ ถ้าแก้ ให้แก้ทั้งหมด
- **บันทึกไฟล์**: ใช้ `saveFile` ใน `src/lib/save-file.ts` เท่านั้น ในแอปบน iPhone ไฟล์ต้องออกทางแผงแชร์ การดาวน์โหลดแบบเดิมทำให้กลับเข้าแอปไม่ได้
- **ตรวจหลัง build**: `npm run check:pwa` อ่าน manifest ไอคอน และภาพจาก `dist/` ส่วน `e2e/install.spec.ts` ถาม Chrome เองว่าติดตั้งได้หรือไม่
- **ภาพในกล่องติดตั้ง** (`public/screenshots/`): ทำใหม่เมื่อหน้าจอเปลี่ยนด้วย
  `APP_PICTURES=1 npx playwright test -c playwright.mock.config.ts app-pictures`

## การแจ้งเตือนแบบ real-time และการส่งออกข้อมูล

- **Real-time**: เมื่อ login กับ backend จริง แอปจะต่อ SignalR ที่ `/hubs/notifications`
  การขายใหม่ทำให้ตัวเลขในหน้า Dashboard และ Inventory อัปเดตเอง และมีข้อความแจ้งเมื่อสินค้าถึงจุดสั่งซื้อ
  (เฉพาะ Admin และ Owner) โค้ดอยู่ที่ `src/app/realtime.ts` โหมด mock ไม่มี hub จึงไม่ทำงานในโหมดนั้น
- **Push notification**: Admin และ Owner จะเห็นรายการรูปกระดิ่งในเมนูผู้ใช้งาน กดเพื่อให้เครื่องนี้ได้รับแจ้งเมื่อสินค้าถึงจุดสั่งซื้อ
  แม้ปิดแอปอยู่ แอปยกเลิกให้เองเมื่อออกจากระบบ ปุ่มจะแสดงเฉพาะเมื่อใช้ได้จริง คือ build แบบ production
  (`npm run build && npm run preview` เพราะต้องมี service worker), เปิดผ่าน HTTPS หรือ localhost,
  และ backend ตั้งค่า push ไว้ โค้ดอยู่ที่ `src/lib/push.ts` และ `public/push-sw.js`
- **ส่งออก CSV**: ปุ่ม "ส่งออก CSV" ในหน้า Inventory (ทุกแถวที่ตรงกับตัวกรอง ไม่ใช่เฉพาะหน้าที่เห็น) และหน้า Customers
  ไฟล์เปิดใน Excel ได้โดยตรงและอ่านภาษาไทยถูกต้อง โค้ดอยู่ที่ `src/lib/export-csv.ts`

## Test ในเบราว์เซอร์จริง (end-to-end)

`npm test` รันใน jsdom กับ API จำลอง ส่วน `npm run e2e` เปิดเบราว์เซอร์จริงด้วย Playwright กับ stack จริง (web, api, postgres)
ครอบคลุม login, การขาย, ราคาที่เปลี่ยนก่อนบันทึก, การขายออฟไลน์แล้วส่งบิล, การอัปเดตข้ามหน้าต่างแบบ real-time และภาษา/โหมดมืด/จอมือถือ

```bash
npx playwright install chromium     # ครั้งแรกเท่านั้น
E2E_URL=http://localhost:8080 E2E_TENANT_ID=... E2E_EMAIL=... E2E_PASSWORD=... npm run e2e
```

- `npm run e2e:mock` ไม่ต้องมี backend ใช้ตรวจสิ่งที่ jsdom ตรวจไม่ได้ เช่น โฟกัส ปุ่มจากเครื่องสแกน และขนาดจอ
  spec อยู่ใน `e2e-mock/` ตั้งค่าใน `playwright.mock.config.ts` และใช้ port 5198
- `npm run e2e` ใช้บัญชี Owner ของ stack ทดสอบเท่านั้น เพราะ test สร้างสินค้าและบิลจริง วิธีรัน stack ในเครื่องอยู่ใน `../deploy/README.md`
- ตั้ง `E2E_SCREENSHOTS=<โฟลเดอร์>` เพื่อเก็บภาพของแต่ละหน้าจอไว้ให้คนตรวจ
- `node scripts/check-realtime.mjs` ตรวจการแจ้งเตือนผ่าน WebSocket โดยไม่ต้องเปิดเบราว์เซอร์ (ใช้ตัวแปร `SMOKE_*` ชุดเดียวกับ smoke test)

## โครงสร้าง

```text
src/
├── app/                # App, router, navigation (เมนูและสิทธิ์ของแต่ละหน้า)
├── features/<name>/    # pages/, components/, api.ts ของแต่ละฟีเจอร์
├── components/ui/      # Button, Input, Select, Card, DataTable, Modal, Toaster, Spinner
├── components/layout/  # AppLayout, Sidebar, Topbar
├── lib/                # api (axios + auto-refresh), query-client, env, cn
├── stores/             # Zustand stores: auth, theme, toast
├── i18n/locales/       # th.json และ th-office.json (ต้นแบบของ key), en.json
├── mocks/              # mock API สำหรับ dev และ test (mock-api = ตัวจับ route, mock-data = ข้อมูล)
├── styles/index.css    # Tailwind + design tokens
└── test/               # setup.ts, render-app.tsx (render ทั้งแอปพร้อม mock สำหรับ test)
```

## ข้อตกลงในโค้ด

- Import ภายในใช้ alias `@/` เช่น `@/lib/env`
- สีใช้ token (`bg-surface`, `text-fg`, `bg-primary`, `border-border`) ไม่ใช้สีจาก palette ตรง ๆ
  เพื่อให้ dark mode และ theme ของแต่ละ tenant ทำงานได้ ค่าอยู่ใน `src/styles/index.css`
- ห้ามใช้ `enum` (tsconfig เปิด `erasableSyntaxOnly`) ให้ใช้ union ของ string แทน
- ใน test ใช้ global ของ Vitest (`expect`, `vi`, `describe`) ไม่ต้อง import จาก `'vitest'`
  เหตุผลอยู่ใน `src/test/setup.ts`
- ข้อความบนหน้าจอทุกคำต้องผ่าน `t('...')` และเพิ่ม key ทั้งใน `th.json` (หรือ `th-office.json`) และ `en.json`
- เพิ่มหน้าใหม่ที่ `src/app/navigation.ts` ที่เดียว เมนูและการตรวจสิทธิ์ของ route จะตามมาเอง
- เรียก API ผ่าน `api` จาก `@/lib/api` เท่านั้น เพื่อให้แนบ token และ refresh อัตโนมัติ
- API contract อยู่ที่ `../docs/API_REFERENCE.md`

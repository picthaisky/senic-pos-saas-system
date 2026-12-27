# Deploy ด้วย Docker Compose + Portainer (Git-based stack)

เอกสารนี้สำหรับคนที่ตั้งค่าและดูแล server ของ Senic POS

## ภาพรวม

```text
push เข้า main
   │
   ▼
GitHub Actions (.github/workflows/deploy.yml)
   1. รัน test ของ backend, frontend และไฟล์ deploy
   2. build image แล้ว push ขึ้น GHCR พร้อม tag ของ commit (sha-xxxxxxxxxxxx) และ latest
   3. สั่ง Portainer ให้ redeploy stack
   4. รอจน /health รายงานเวอร์ชันใหม่ ถ้าไม่ใช่เวอร์ชันนี้ run จะ fail
   (ถ้ายังไม่ได้ตั้งค่าการ deploy ข้อ 3 และ 4 ไม่ทำ และ run มี job "Nothing was deployed")
   │
   ▼
Portainer ดึง deploy/docker-compose.yml จาก Git repo นี้ แล้วรัน 3 container
   web (nginx + React)  →  api (.NET)  →  postgres
```

Stack เป็นแบบ **Git-based**: Portainer อ่านไฟล์ compose จาก repo โดยตรง การแก้ไฟล์ compose จึง deploy ด้วยขั้นตอนเดียวกับโค้ด

| ไฟล์                                     | หน้าที่                                                    |
| --------------------------------------- | ------------------------------------------------------- |
| `deploy/docker-compose.yml`             | Stack ของ production                                    |
| `deploy/stack.env.example`              | รายการตัวแปรของ stack พร้อมคำอธิบาย                        |
| `deploy/portainer.mjs`                  | Script สั่ง Portainer: `create`, `preflight`, `deploy`, `wait-healthy` |
| `deploy/smoke-test.mjs`                 | ตรวจ stack ที่รันอยู่: โหมดอ่านอย่างเดียวและโหมดเต็ม             |
| `.github/workflows/ci.yml`              | Test ทุก pull request                                    |
| `.github/workflows/deploy.yml`          | Build image และ deploy เมื่อ push เข้า `main`              |
| `.github/workflows/portainer-stack.yml` | สร้าง stack ครั้งแรก (กดรันเอง)                             |

## สิ่งที่ต้องมีก่อน

- Server ที่มี Docker และ Portainer (ทดสอบการออกแบบกับ API ของ Portainer CE 2.x)
- **HTTPS reverse proxy** (เช่น Nginx Proxy Manager, Traefik, Caddy) ชี้มาที่ port ของ `web`
  ระบบ login ใช้ cookie แบบ `Secure` ถ้าเปิดผ่าน HTTP ธรรมดา ผู้ใช้จะหลุด login ทุกครั้งที่ reload
  และ push notification กับการติดตั้งเป็นแอปก็ต้องใช้ HTTPS
- GitHub Actions ต้องเรียก Portainer ได้ ถ้า Portainer อยู่ในเครือข่ายภายใน ดูหัวข้อ "Portainer ที่เข้าจากอินเทอร์เน็ตไม่ได้"
- Docker network `senic-internal` ที่ stack ของ Senic ใช้ร่วมกัน สร้างครั้งเดียวต่อ server ก่อน deploy ครั้งแรก
  (stack ไม่ start ถ้ายังไม่มี): `docker network create --subnet 172.30.0.0/24 senic-internal`

## ขั้นที่ 1: ให้ Portainer ดึง image ได้

Workflow push image ไปที่ `ghcr.io/picthaisky/senic-pos-saas-system-api` และ `-web`
Package ใหม่บน GHCR อาจเริ่มต้นเป็น private เลือกทางใดทางหนึ่ง:

- เปลี่ยน package เป็น public ที่ GitHub → Packages → Package settings → Change visibility
- หรือเพิ่ม registry ใน Portainer ที่ **Registries → Add registry** ใช้ `ghcr.io` กับ GitHub token ที่มีสิทธิ์ `read:packages`

Image จะมีหลัง workflow Deploy รันสำเร็จครั้งแรก (ขั้น build ทำงานได้แม้ยังไม่ได้ตั้งค่า Portainer ส่วนขั้น deploy จะ fail จนกว่าจะทำขั้นที่ 2–3)

## ขั้นที่ 2: เตรียมค่าความลับ

ดูรายการทั้งหมดใน [stack.env.example](stack.env.example) ค่าที่ต้องมี:

| ตัวแปร                      | ค่า                                                  |
| -------------------------- | --------------------------------------------------- |
| `POSTGRES_PASSWORD`        | รหัสผ่านฐานข้อมูล (ห้ามมี `;`)                            |
| `JWT_KEY`                  | ตัวอักษรสุ่มอย่างน้อย 32 ตัว เช่น `openssl rand -base64 48` |
| `BOOTSTRAP_TENANT_ID`      | UUID ของร้าน ผู้ใช้ login ด้วยรหัสร้านสั้น ๆ หรือค่านี้ก็ได้ |
| `BOOTSTRAP_OWNER_EMAIL`    | อีเมลของผู้ใช้คนแรก (role Owner)                        |
| `BOOTSTRAP_OWNER_PASSWORD` | รหัสผ่านของผู้ใช้คนแรก อย่างน้อย 12 ตัวอักษร                 |

ผู้ใช้คนแรกของการติดตั้งใหม่มาจากตัวแปร `BOOTSTRAP_*` (หรือจาก platform เมื่อสร้างร้าน) ผู้ใช้คนต่อไปเพิ่มที่เมนู "ผู้ใช้งาน"
ตอนสร้าง API เขียน**รหัสร้าน** (เช่น `K7RM-4WXC`) ลง log ของ container `api` เจ้าของร้านดูรหัสนี้ได้ที่หน้า "ตั้งค่าร้าน" ด้วย
API สร้างผู้ใช้นี้ครั้งเดียวตอน start ถ้าร้านนั้นยังไม่มีผู้ใช้เลย การ start ครั้งต่อไปจะไม่แตะรหัสผ่านเดิม
**หลัง login สำเร็จครั้งแรก ให้ลบ `BOOTSTRAP_OWNER_PASSWORD` ออกจาก stack**

### ให้ทีมงานผู้ให้บริการเข้าดูร้าน แบบดูอย่างเดียว (ไม่บังคับ ปิดไว้เป็นค่าเริ่มต้น)

| ตัวแปร | ค่า |
| --- | --- |
| `SUPPORT_ACCESS_ENABLED` | `true` เพื่อเปิด, `false` หรือไม่ตั้ง = ปิด ต้องตั้ง `PUBLIC_URL` ด้วย **ใส่ได้แค่สองค่านี้** ค่าอื่น เช่น `yes` หรือ `1` ทำให้ API ไม่ขึ้น |
| `SUPPORT_SESSION_MINUTES` | อายุของการเข้าดูหนึ่งครั้งเป็นนาที ค่าเริ่มต้น 30 (5–120) ต้องเป็นตัวเลข ต่ออายุไม่ได้ |

เมื่อเปิด ทีมงานกดจากคอนโซลของ tenants platform แล้วได้ลิงก์ที่ใช้ได้ครั้งเดียวภายใน 5 นาที ลิงก์เปิดร้านให้ดูได้เท่าที่เจ้าของร้านเห็น
แต่ API ปฏิเสธทุกคำสั่งที่ไม่ใช่การอ่าน (`403` `support_read_only`) ร้านเห็นการเข้าดูแต่ละครั้งพร้อมเหตุผลในประวัติการแก้ไข
การเข้าดูที่เริ่มไปแล้วหยุดกลางคันไม่ได้: การปิดสวิตช์นี้หรือการระงับร้านมีผลกับลิงก์ใหม่เท่านั้น การเข้าดูที่เปิดอยู่จบเองเมื่อครบเวลา
หลัง redeploy ดู log ของ `api`: ต้องมี `Support access: on` ถ้าเห็น `off, although SupportAccess:Enabled is set` แปลว่า `PUBLIC_URL` ยังไม่ถูกต้อง
รายละเอียดอยู่ใน [API reference](../docs/API_REFERENCE.md) §2 และ §7

### ที่อยู่สาธารณะ สำหรับลิงก์กู้บัญชีเจ้าของร้าน (ไม่บังคับ)

| ตัวแปร | ค่า |
| --- | --- |
| `PUBLIC_URL` | ที่อยู่ https ที่ผู้ใช้เปิดแอป เช่น `https://pos.example.com` (ไม่มี path) |
| `OWNER_RECOVERY_LINK_MINUTES` | อายุลิงก์เป็นนาที ค่าเริ่มต้น 30 (5–1440) |

ใช้สร้างลิงก์ให้เจ้าของร้านที่ลืมรหัสผ่านเท่านั้น ถ้าไม่ตั้งหรือไม่ใช่ที่อยู่ https สาธารณะ platform จะได้ `503` `recovery_not_configured`
ส่วนอื่นทำงานปกติ หลัง redeploy ดู log ของ `api`: ต้องมี `Owner recovery: links can be made` รายละเอียดอยู่ใน [API reference](../docs/API_REFERENCE.md) §2 และ §7

- ใครถือลิงก์ก็ตั้งรหัสผ่านของเจ้าของร้านได้ ผู้ให้บริการต้องยืนยันตัวเจ้าของร้านก่อน และส่งไปที่อีเมลที่ POS ตอบเท่านั้น
  ใครอนุมัติได้ ใช้หลักฐานใด และขั้นตอนเมื่อเจ้าของใช้อีเมลนั้นไม่ได้แล้ว เป็นเรื่องที่เจ้าของโครงการต้องกำหนด
- access token ที่ออกไปแล้วยังใช้ได้ไม่เกิน 15 นาทีหลังกู้บัญชี ร้านที่ถูกระงับยังคงถูกระงับ

### เชื่อมกับ senic-tenants-platform (ไม่บังคับ)

Platform จัดการร้านและแพ็กเกจผ่าน integration API ของ API (`/internal/platform/v1`) ที่ port 8081
port นี้ไม่ publish ออก host และ nginx ตอบ `404` ให้ `/internal/` เสมอ platform เรียกถึงได้ทาง network `senic-internal`
ที่ชื่อ `senic-pos-api` เท่านั้น กติกาทั้งหมดอยู่ที่ `docs/integration-security.md` ของ repo senic-tenants-platform

| ตัวแปร                          | ค่า                                                                                                     |
| ------------------------------ | ------------------------------------------------------------------------------------------------------ |
| `PLATFORM_KEY_SHA256`          | SHA-256 (hex ตัวเล็ก) ของ key ที่ platform ถือ (`printf '%s' "$KEY" \| sha256sum`) ว่าง = ปิด integration API |
| `PLATFORM_KEY_SHA256_ROTATING` | hash ตัวที่สองที่รับได้ ใช้ระหว่างเปลี่ยน key เท่านั้น                                                               |
| `PLATFORM_ALLOWED_NETWORK`     | ที่อยู่ของ platform บน `senic-internal` (ค่าเริ่มต้น `172.30.0.10/32`)                                         |
| `ENFORCE_ENTITLEMENTS`         | `true` = ใช้แพ็กเกจจาก platform บังคับ login, limit และ feature ให้เป็น `false` จนกว่าทุกร้านได้แพ็กเกจแล้ว        |
| `STACK_SUBNET`                 | subnet ของ network ของ stack นี้ (ค่าเริ่มต้น `172.30.1.0/24`) ดูหัวข้อ "เครือข่ายที่ API เชื่อ `X-Forwarded-For`"    |

เปลี่ยน key: ใส่ hash ใหม่ใน `PLATFORM_KEY_SHA256_ROTATING` แล้ว redeploy, เปลี่ยน key ที่ platform,
จากนั้นย้าย hash ใหม่ไป `PLATFORM_KEY_SHA256` และล้าง `PLATFORM_KEY_SHA256_ROTATING`

## ขั้นที่ 3: สร้าง stack (ทำครั้งเดียว)

เลือกวิธีใดวิธีหนึ่ง

### วิธี A: ใน Portainer UI

1. **Stacks → Add stack** ตั้งชื่อ `senicpos` แล้วเลือก **Git Repository**
2. Repository: `https://github.com/picthaisky/senic-pos-saas-system` (repo เป็น public จึงไม่ต้องใส่ credential)
3. **Repository reference**: `refs/heads/main`
4. **Compose path**: `deploy/docker-compose.yml`
5. **Environment variables**: ใส่ค่าจากขั้นที่ 2
6. กด **Deploy the stack**

### วิธี B: ผ่าน GitHub Actions

1. ใน Portainer สร้าง access token: คลิกชื่อผู้ใช้มุมขวาบน → **My account** → **Access tokens** → **Add access token**
2. ใน GitHub ไปที่ **Settings → Environments** สร้าง environment ชื่อ `production` แล้วเพิ่ม:

   | ชนิด      | ชื่อ                         | ค่า                                                        |
   | -------- | -------------------------- | --------------------------------------------------------- |
   | Secret   | `PORTAINER_URL`            | เช่น `https://portainer.example.com`                       |
   | Secret   | `PORTAINER_API_KEY`        | access token จากข้อ 1                                      |
   | Secret   | `POSTGRES_PASSWORD`        |                                                           |
   | Secret   | `JWT_KEY`                  |                                                           |
   | Secret   | `BOOTSTRAP_OWNER_PASSWORD` |                                                           |
   | Variable | `PORTAINER_ENDPOINT_ID`    | เลข environment ใน Portainer (ดูจาก URL `#!/2/docker/...`) |
   | Variable | `BOOTSTRAP_TENANT_ID`      |                                                           |
   | Variable | `BOOTSTRAP_OWNER_EMAIL`    |                                                           |
   | Variable | `PORTAINER_STACK_NAME`     | ไม่ใส่ก็ได้ ค่าเริ่มต้นคือ `senicpos`                              |
   | Variable | `WEB_PORT`                 | ไม่ใส่ก็ได้ ค่าเริ่มต้นคือ `8080`                                  |
   | Variable | `PUBLIC_URL`               | ไม่ใส่ก็ได้ ที่อยู่ https สาธารณะของแอป |

3. ไปที่ **Actions → Create Portainer stack → Run workflow**

Workflow นี้ไม่แก้ stack ที่มีอยู่แล้ว ถ้ามี stack ชื่อเดียวกันจะหยุดพร้อมข้อความแจ้ง

## ขั้นที่ 4: ตั้งค่าการ deploy อัตโนมัติ

**ถ้ายังไม่ได้ตั้งค่า** (ไม่มีทั้ง `PORTAINER_API_KEY` และ `PORTAINER_WEBHOOK_URL`) workflow `Deploy` build และ push image ตามปกติแต่**ไม่แตะ stack ที่รันอยู่**
run ไม่ fail แต่มีคำเตือนและ job ชื่อ **"Nothing was deployed"** run สีเขียวแบบนี้พิสูจน์แค่ว่า image ถูกสร้าง ไม่ได้บอกว่า production รันเวอร์ชันใด
(หน้า Deployments ของ GitHub อาจแสดงว่า deploy ไป `production` แล้ว เพราะ job ใช้ environment นั้น ให้ดูจาก job และ `/health` แทน)

**ถ้าตั้งค่าแล้ว** run เป็นสีเขียวได้เมื่อ deploy สำเร็จและ `/health` รายงาน tag ของ commit นั้นเท่านั้น ความผิดพลาดหรือเวอร์ชันที่ยืนยันไม่ได้ทำให้ run fail
ต้องตั้ง Variable `HEALTH_URL` (เช่น `https://pos.example.com/health`) ด้วย ถ้าไม่ตั้ง workflow จะ **fail ก่อน redeploy** เพราะจะยืนยันผลไม่ได้
`/health` รายงานเวอร์ชันของ API เท่านั้น workflow ยังยืนยันเวอร์ชันของ `web` ไม่ได้

ก่อนเปิดใช้ ให้เจ้าของระบบบันทึก `version` จาก `/health` ของ production, digest ของ image และวิธีที่ stack อัปเดตอยู่จริง
แล้วเลือกวิธีเดียว ถ้าใช้ GitHub ให้ปิด GitOps polling ใน Portainer และสร้าง network `senic-internal` ให้เสร็จก่อน redeploy ครั้งแรก

ใน environment `production` ของ GitHub เลือกแบบใดแบบหนึ่ง

| แบบ             | ต้องตั้ง                                       | ผล                                                                          |
| --------------- | ------------------------------------------- | --------------------------------------------------------------------------- |
| **API (แนะนำ)** | Secret `PORTAINER_URL`, `PORTAINER_API_KEY` | Stack ถูกตรึงไว้ที่ image ของ commit นั้น (`IMAGE_TAG=sha-...`) รู้แน่ชัดว่ารันเวอร์ชันไหน |
| **Webhook**     | Secret `PORTAINER_WEBHOOK_URL`              | Portainer ดึง image `latest` ใหม่ ไม่ต้องให้ API key กับ GitHub                   |

แบบ Webhook: เปิด **GitOps updates** ใน stack เลือก Mechanism เป็น **Webhook** เปิด **Re-pull image** แล้วคัดลอกลิงก์มาใส่ใน secret
(หรือติ๊ก `enable_webhook` ตอนรัน workflow สร้าง stack แล้วคัดลอก URL จาก log)
URL นี้คือกุญแจ ใครมีก็สั่ง redeploy ได้ เอกสารของ Portainer บางหน้าระบุว่า stack webhook เป็นของ Business Edition
ถ้าใช้ Community Edition ให้ลองก่อนว่าใช้ได้ หรือใช้แบบ API

แบบ Webhook ใช้ image `latest` ถ้า stack ตรึง `IMAGE_TAG` เป็นค่าอื่นไว้ เวอร์ชันจะไม่ตรงและ run จะ fail

ถ้าต้องการให้มีคนอนุมัติก่อน deploy ให้เพิ่ม **Required reviewers** ใน environment `production`

## Release ด้วย Jenkins

อีกทางหนึ่งแทน workflow ของ GitHub Actions: GitHub → Jenkins → Harbor → Portainer ไฟล์ที่เกี่ยวข้องคือ `Jenkinsfile`
และ `deploy/jenkins/` **ให้ GitHub หรือ Jenkins deploy ได้ทางเดียวเท่านั้น** (ดู "ย้ายมาใช้ Jenkins" ด้านล่าง)
คู่มือทีละขั้น (ตั้ง job, เปิด deploy, ขึ้น release, ย้อนกลับ, แก้ปัญหา): [docs/jenkins-guide.th.md](../docs/jenkins-guide.th.md)

```text
GitHub (push)
   |  webhook หรือ Jenkins ถามเองทุก 5 นาที
   v
Jenkins (Jenkinsfile)      test ของ backend และ frontend แล้ว build image 2 ตัว
   |  เฉพาะ main
   v
Harbor                     <registry>/<project>/senic-pos-saas-system-{api,web}:sha-...
   |  หลังมีคนกด Deploy ใน Jenkins
   v
Portainer                  stack ที่สร้างจาก repository นี้: ตั้ง `IMAGE_REGISTRY` และ `IMAGE_TAG` แล้ว deploy ใหม่จาก Git
   v
/health                 ต้องรายงาน tag นั้น
```

- **`main`**: รัน check, build image แล้ว publish ขึ้น Harbor ด้วย tag `sha-` ตามด้วย 12 ตัวแรกของ commit
  (ไม่มี `latest` และ tag ที่ publish แล้วไม่ถูกแทนที่) จากนั้นหยุดรอคนกด **Deploy** สูงสุด 4 ชั่วโมง
  ถ้าไม่มีคนตอบหรือกด **Abort** run จบแบบ aborted, image ยังอยู่ใน Harbor และไม่มีอะไรถูก deploy
- **Run ที่รอคำตอบจะกัน run ถัดไปของ `main` ไว้** ต้องตอบหรือ abort ถ้ามี commit ใหม่เข้ามาระหว่างรอ การกด Deploy ของ run เก่าจะถูกปฏิเสธ
  ("Nothing was deployed") แล้ว run ถัดไปจะถามใหม่สำหรับ commit ล่าสุด
- **Build with Parameters**: ปิด `DEPLOY` เพื่อ publish อย่างเดียว เปิด `SCAN_IMAGES` เพื่อสแกน image ด้วย Trivy ก่อน publish
  (run fail เมื่อพบช่องโหว่ระดับ HIGH หรือ CRITICAL ที่มีตัวแก้)
- **อย่าหยุด run ระหว่างขั้น Deploy**: Portainer จะทำต่อจนจบ การหยุดทำให้ไม่รู้ผล

### สิ่งที่ Jenkins ตรวจ และไม่ตรวจ

| Check ใน `ci.yml` | Jenkins |
| --- | --- |
| Backend tests | รัน กับ PostgreSQL ที่สร้างเฉพาะ run นั้น |
| Frontend checks | รัน |
| Deployment files | รัน |
| Integration contract | **ไม่รัน** |
| Stack end-to-end (smoke test, backup, browser tests) | **ไม่รัน** |

สอง check ที่ไม่รันต้องเริ่ม stack ของตัวเองด้วยชื่อ, network (`senic-internal`) และพอร์ตที่ production บน host เดียวกับ Jenkins ใช้อยู่
GitHub Actions รัน check เหล่านี้กับทุก pull request **แต่นับเฉพาะเมื่อ run นั้นเขียวจริง** ถ้า Actions ไม่ทำงาน (เช่น บัญชี GitHub ติดเรื่องการชำระเงิน job จะไม่เริ่มเลย)
check เหล่านี้ไม่ได้รันที่ไหน ให้รันด้วยมือในเครื่องก่อน release อย่า merge pull request ที่ check ของ GitHub ไม่ผ่านหรือไม่ได้รัน

Jenkins ต้องมีแค่ git และ docker CLI เครื่องมืออื่นรันใน container ที่เห็นเฉพาะ checkout ของ run นั้น
(`deploy/jenkins/in-container.sh` ซึ่งเป็นไฟล์เดียวกับของ senic-tenants-platform) ต้องใช้ Docker 26 ขึ้นไปบน host
image ถูก build จากสำเนาของ checkout ที่เก็บไว้ก่อน check ตัวแรกจะรัน สิ่งที่ check เขียนลง workspace จึงไม่เข้าไปใน image

### Jenkins อยู่บน host เดียวกับ production

Jenkins ถือ Docker ของ host ที่รัน production ของทุก product ดังนั้น **ทุกบัญชีของ Jenkins, credential ทั้งสามตัวของมัน
และทุกคนที่ merge เข้า `main` ได้ มีสิทธิ์เท่ากับ root บน host นั้น**: ฐานข้อมูล, backup และ stack ของทุก product

- job ต้อง build เฉพาะ `main` (**Pipeline** ธรรมดา ไม่ใช่ Multibranch) ห้ามให้ Jenkins build branch อื่น, pull request หรือ fork
  จนกว่างานของ Jenkins จะย้ายไปเครื่องที่ไม่ใช่ production เพราะ `Jenkinsfile` ของ branch จะรันโดยไม่มีใครตรวจ
- ใช้บัญชี Jenkins ของแต่ละคน ไม่ใช้บัญชีร่วม เพื่อให้ log บอกได้ว่าใครอนุมัติ
- การตัดสินใจเรื่องนี้บันทึกไว้ที่ `docs/decisions.md` ของ senic-tenants-platform (SD-1 และ RD-3)

### ตั้งค่า

Jenkins, Harbor และ Portainer ใช้ชุดเดียวกับ senic-tenants-platform ขั้นตอนตั้งค่าครั้งแรกอยู่ใน
`docs/jenkins-guide.th.md` ของ repository นั้น ที่ใช้ร่วมกันและไม่ต้องตั้งซ้ำ:

| ชนิด | ชื่อ | ค่า |
| --- | --- | --- |
| Credential | `github-pat` | token ที่อ่าน repository นี้ได้ด้วย |
| Credential | `harbor-robot-push` | robot ของ Harbor ที่ push ได้ |
| Credential | `portainer-api-key-prod` | access token ของ user Jenkins ใน Portainer user นั้นต้องจัดการ stack ของ product นี้ได้ด้วย |
| ตัวแปร | `SENIC_IMAGE_REGISTRY` | host ของ registry ตามด้วยชื่อ project เช่น `harbor.example.com/senic` |
| ตัวแปร | `SENIC_PORTAINER_URL` | ที่อยู่ Portainer ภายในเครือข่าย |
| ตัวแปร | `SENIC_DEPLOY_APPROVERS` | user หรือ group ของ Jenkins ที่กด Deploy ได้ คั่นด้วย `,` **ต้องตั้งก่อนเปิด deploy** ไม่เช่นนั้น run fail ที่ขั้น Prepare |
| ตัวแปร | `SENIC_HEALTH_TIMEOUT_SECONDS` | เวลารอเวอร์ชันใหม่หลังสั่ง deploy (วินาที) ไม่ตั้ง: 900 |

เฉพาะ product นี้ ตั้งที่ **Manage Jenkins > System > Global properties > Environment variables**:

| ชื่อ | ค่า |
| --- | --- |
| `SENIC_POS_HEALTH_URL` | ที่อยู่ health เต็ม เช่น `https://pos.example.com/health` **ตั้งแล้วเท่ากับเปิดให้ Jenkins deploy product นี้** ไม่ตั้ง: `main` จะ publish อย่างเดียว |
| `SENIC_POS_STACK_NAME` | ชื่อ stack ถ้าไม่ใช่ `senicpos` |
| `SENIC_POS_STACK_ID` | เลข id ของ stack เมื่อมีชื่อซ้ำกัน |

แล้วสร้าง job: **New Item > Pipeline**, *Pipeline script from SCM*, Git, URL ของ repository นี้, credential `github-pat`,
branch `*/main`, Script Path `Jenkinsfile`

### ย้ายมาใช้ Jenkins

ทำตามลำดับ ขั้นที่ 1–2 ไม่แตะ production

1. รัน job ขณะที่ยังไม่ได้ตั้ง `SENIC_POS_HEALTH_URL`: `main` จะ publish แล้วจบด้วย `sha-... published, not deployed`
2. ตรวจใน Harbor ว่ามี image ครบ 2 ตัวด้วย tag เดียวกัน
3. **ปิดทาง deploy ของ GitHub ก่อน**: ลบ `PORTAINER_API_KEY` และ `PORTAINER_WEBHOOK_URL` ออกจาก GitHub ทั้งใน **repository secrets** และใน environment `production` (ตรวจทั้งสองที่) แล้วปิด webhook และ GitOps polling ของ stack ใน Portainer
   ถ้าเปิดไว้ทั้งสองทาง GitHub จะตั้ง `IMAGE_TAG` ของ commit ใหม่ขณะที่ stack ชี้ไปที่ Harbor แล้ว ซึ่ง image นั้นอาจยังไม่ถูก publish
4. **จดทางกลับไว้ก่อน**: อ่านเวอร์ชันที่รันอยู่จาก /health และค่า `IMAGE_TAG`, `IMAGE_REGISTRY` ของ stack ใน Portainer แล้วจดไว้
   ถ้า stack ไม่ได้ตั้ง `IMAGE_TAG` มันรัน `latest` ของ GHCR ซึ่งเปลี่ยนได้ ทางกลับคือ tag `sha-...` ของเวอร์ชันที่อ่านได้ ไม่ใช่ `latest`
   และ Portainer ต้องยังดึงจาก GHCR ได้ (อย่าลบ registry ของ GHCR ออกจาก Portainer)
5. ให้ user ของ Jenkins ใน Portainer จัดการ stack นี้ได้ และตรวจว่า environment ใช้ registry ของ Harbor ได้
6. ตั้ง `SENIC_DEPLOY_APPROVERS` และ `SENIC_POS_HEALTH_URL` แล้วรัน job อีกครั้ง ตรวจว่า container backup เป็น healthy และ disk มีที่ว่าง ก่อนกด **Deploy**
   ครั้งแรกให้ทำนอกเวลาใช้งาน และดู: ตัวแปรของ stack ยังครบ, มี dump ก่อน deploy ตัวใหม่, /health รายงาน tag ใหม่
7. เก็บบรรทัด `Before:` ใน log ไว้ทุกครั้ง มันบอก `IMAGE_REGISTRY` และ `IMAGE_TAG` ก่อนหน้า

Repository นี้เป็น public: ห้ามตั้งให้ Jenkins build pull request ไม่ว่ากรณีใด เพราะ `Jenkinsfile` จาก fork จะรันบน host ของ production

### เมื่อ run fail

| ขั้น | ความหมาย | วิธีแก้ |
| --- | --- | --- |
| *Prepare* | ตัวแปร `SENIC_*` ขาดหรือเขียนผิดรูปแบบ ข้อความบอกว่าตัวไหน | แก้ตัวแปรใน Jenkins |
| ขั้นใดก็ได้ มีข้อความขึ้นต้น `in-container.sh:` | หา container ของ Jenkins ไม่เจอ หรือ checkout ไม่ได้อยู่บน volume ของมัน | ตั้งตัวแปรที่ข้อความระบุ |
| ขั้นใดก็ได้ Docker แจ้งเรื่อง `volume-subpath` | Docker บน host เก่ากว่า 26 | อัปเกรด Docker |
| *Publish*: `unauthorized` หรือ `denied` | robot push ไม่ได้ หรือไม่มี project นั้น | ตรวจ robot และ `SENIC_IMAGE_REGISTRY` |
| *Publish*: `Could not ask the registry` | registry ไม่ตอบ ยังไม่มีอะไรถูก push เพิ่ม | รันใหม่ |
| *Deploy*: `Nothing was deployed` | checkout ไม่ใช่ commit ที่อนุมัติ (มี commit ใหม่ระหว่างรอ) หรือตัวแปรถูกลบระหว่างรอ | run ถัดไปจะถามใหม่ |
| *Deploy*: ข้อความของ Portainer | Portainer ปฏิเสธหรือทำไม่สำเร็จ | ดู stack ใน Portainer ถ้าเป็น `401` ตอน pull ให้ตรวจ registry ของ Harbor ใน Portainer |
| *Deploy*: `The outcome is unknown` | คำสั่งถูกส่งแล้วแต่ Portainer ไม่ตอบทันเวลา การ deploy อาจกำลังทำหรือเสร็จแล้ว | ขั้นรอ health เป็นตัวตัดสิน ถ้า fail ให้ดู stack ใน Portainer ก่อน deploy ซ้ำหรือ rollback |
| *Deploy* ตอนรอ health | /health ไม่รายงาน tag ในเวลาที่กำหนด | ไม่มีอะไรย้อนกลับเอง ตรวจ container แล้วทำตามหัวข้อ Rollback |

ย้อนกลับ: ตั้ง `IMAGE_TAG` เดิมใน stack (และ `IMAGE_REGISTRY` เดิม ถ้า release นั้นอยู่ใน registry อื่น) แล้ว deploy ใหม่ ตามหัวข้อ Rollback
image และ build layer ไม่ถูกลบเอง ดูขนาดด้วย `docker system df` บน host แล้วลบของเก่าเป็นระยะ

## การใช้งานประจำ

- **Deploy**: ใช้ทางเดียวที่เปิดไว้ — GitHub: merge เข้า `main` (เฉพาะเมื่อมีการแก้ใน `backend/`, `frontend/`, `deploy/` หรือ workflow) หรือกด **Run workflow** ที่ Actions → Deploy;
  Jenkins: merge เข้า `main` แล้วคนใน `SENIC_DEPLOY_APPROVERS` กด **Deploy** ใน run นั้น (ทุก commit ของ `main` รวมที่แก้แค่เอกสาร) ดู [คู่มือ Jenkins](../docs/jenkins-guide.th.md)
- **ดูว่ารันเวอร์ชันไหน**: เปิด `https://<โดเมน>/health` ดูค่า `version`
- **เฝ้าระวัง**: ให้บริการตรวจจากภายนอกเรียก `https://<โดเมน>/health/ready` ซึ่งตอบ `503` เมื่อ API ต่อฐานข้อมูลไม่ได้
  (`/health` ตอบว่าปกติตราบที่ตัวแอปยังทำงาน จึงไม่พอสำหรับการแจ้งเตือน)
- **เพิ่มหรือปิดบัญชีพนักงาน**: เจ้าของร้านทำเองได้ที่เมนู "ผู้ใช้งาน" บัญชีแรกของร้านยังมาจากตัวแปร `BOOTSTRAP_*`
- **จำนวน proxy หน้า API**: ตั้ง `FORWARD_LIMIT` ให้ตรงกับจำนวน proxy จริง (nginx ของ stack นี้ 1 ชั้น บวก reverse proxy HTTPS ถ้ามี)
  ถ้าตั้งน้อยไป ผู้ใช้ทุกคนจะถูกนับเป็น IP เดียวกันและโดนจำกัดการ login พร้อมกัน ถ้าตั้งมากไป ผู้โจมตีปลอม IP ได้
- **เครือข่ายที่ API เชื่อ `X-Forwarded-For`**: เฉพาะ network ของ stack นี้เอง (`STACK_SUBNET` ค่าเริ่มต้น `172.30.1.0/24`)
  ซึ่ง compose กำหนด subnet ให้ตรงกันเอง ไม่ใช่ทุก private range เพราะ API อยู่บน `senic-internal` ด้วย
  container ของ stack อื่นบน network นั้นยิงตรงเข้า port 8080 ได้ ถ้า API เชื่อ header จากที่นั่น ก็ปลอม IP หลบการจำกัดการ login ได้
  - `STACK_SUBNET` ต้องไม่ซ้อนกับ network อื่นบน host (รวม `senic-internal`) แต่ละ stack ใช้ช่วงของตัวเอง ถ้าชนกัน stack จะไม่ start
  - reverse proxy HTTPS บน host เดียวกันเข้ามาจาก gateway ของ network นี้ จึงไม่ต้องตั้งอะไรเพิ่ม ถ้า proxy อยู่เครื่องอื่น ใส่ที่อยู่ของมันใน `TRUSTED_PROXY_NETWORK`
  - **stack ที่สร้างก่อนมี `STACK_SUBNET`**: หลัง redeploy ตรวจว่า network ได้ subnet ใหม่แล้ว
    `docker network inspect senicpos_internal --format '{{range .IPAM.Config}}{{.Subnet}}{{end}}'` ต้องได้ค่าเดียวกับ `STACK_SUBNET`
    (docker compose รุ่นใหม่สร้าง network ใหม่ให้เอง รุ่นเก่าอาจไม่ทำ) ถ้าไม่ตรง ให้หยุด stack ลบ network นั้น (`docker network rm senicpos_internal`) แล้ว deploy ใหม่
    ไม่เช่นนั้น API จะไม่เชื่อที่อยู่ที่ nginx ส่งมา และผู้ใช้ทุกคนถูกนับเป็น IP เดียวกัน
- **Rollback**: ดูหัวข้อ "Rollback" ด้านล่าง
- **สำรองและกู้คืนฐานข้อมูล**: ดูหัวข้อ "สำรองและกู้คืนฐานข้อมูล" ด้านล่าง
- **Log ของ API**: ดูใน Portainer ที่ container `api` ไฟล์ log เก็บใน volume `api-logs`
- **ขนาด log ของ container**: ทุก container เก็บ log ไม่เกิน 5 ไฟล์ ไฟล์ละ 10 MB (`LOG_MAX_FILE`, `LOG_MAX_SIZE`)
  - **ก่อน deploy ครั้งแรกที่มีค่านี้** ตรวจบน server ด้วย `docker info --format '{{.LoggingDriver}}'`: ได้ `json-file` ไม่ต้องทำอะไร, ได้ `local` ให้ตั้ง `LOG_DRIVER=local`
    ได้ค่าอื่น (เช่น `journald`, `syslog`) แปลว่า server ส่ง log ไปที่อื่น: ค่าเริ่มต้นจะเปลี่ยน stack นี้กลับมาใช้ `json-file` และ container จะไม่ start ถ้าตั้ง driver นั้นใน `LOG_DRIVER`
    เพราะตัวเลือกขนาดใช้กับ driver นั้นไม่ได้ ให้เอา `logging: *logging` ออกจากทุก service แล้วจำกัดขนาดที่ปลายทางแทน
  - มีผลเมื่อ container ถูกสร้างใหม่ ตรวจหลัง deploy ด้วย `docker inspect -f '{{json .HostConfig.LogConfig}}' <container>`
  - ค่านี้**ไม่จำกัด**ไฟล์ log ใน volume `api-logs` ซึ่งขึ้นไฟล์ใหม่ทุกวัน ระยะเวลาเก็บไฟล์เหล่านี้และผู้รับแจ้งเตือนเมื่อดิสก์ใกล้เต็มยังต้องให้เจ้าของระบบกำหนด

## ตรวจ production หลัง deploy

ตั้ง Variable `SMOKE_URL` (เช่น `https://pos.example.com`) ใน environment `production` แล้ว workflow จะรัน
`deploy/smoke-test.mjs` โหมดอ่านอย่างเดียวหลัง deploy ทุกครั้ง ถ้าข้อใดไม่ผ่าน workflow จะ fail ให้เห็น

ถ้าเพิ่ม Secret `SMOKE_TENANT_ID`, `SMOKE_EMAIL`, `SMOKE_PASSWORD` ของบัญชี Owner หรือ Admin จะตรวจการ login
และการอ่านข้อมูลด้วย แนะนำให้สร้างบัญชีแยกสำหรับงานนี้ ถ้าไม่ใส่จะตรวจเฉพาะส่วนที่ไม่ต้อง login
workflow ไม่ rollback ให้เอง: เมื่อ fail ให้ทำตามหัวข้อ "Rollback"

## สำรองและกู้คืนฐานข้อมูล

Stack สำรองฐานข้อมูลเองสองแบบ เก็บใน volume `db-backups`:

| ไฟล์                                     | เกิดเมื่อ                                          | เก็บไว้                               |
| --------------------------------------- | ----------------------------------------------- | ----------------------------------- |
| `predeploy-<เวลา UTC>-<IMAGE_TAG>.dump` | ทุกครั้งที่ deploy ก่อน API รุ่นใหม่จะ start และ migrate | 5 ไฟล์ล่าสุด (`BACKUP_KEEP_PREDEPLOY`) |
| `scheduled-<เวลา UTC>.dump`             | ทุก 24 ชั่วโมง (`BACKUP_INTERVAL_HOURS`)           | 14 วัน (`BACKUP_KEEP_DAYS`)          |
| `manual-*.dump`                         | สั่งเอง                                           | ไม่ถูกลบอัตโนมัติ                        |

- ถ้าการสำรองก่อน deploy ล้มเหลว API รุ่นใหม่จะไม่ start (ไม่มีข้อมูลสำรอง ก็ไม่ migrate) ดูสาเหตุที่ log ของ container `backup-before-deploy`
- Container `backup` เป็น unhealthy เมื่อไฟล์สำรองตามเวลาล่าสุดเกินกำหนดไปมากกว่า 2 ชั่วโมง
- **ไฟล์สำรองอยู่บน server เดียวกับฐานข้อมูล** ถ้า server หรือดิสก์เสีย จะเสียทั้งคู่ จนกว่าจะตั้งปลายทางนอก server ตามหัวข้อถัดไป
- เผื่อพื้นที่ดิสก์ประมาณ 20 เท่าของขนาดไฟล์ dump หนึ่งไฟล์

สั่งสำรองเองและดูรายการไฟล์ (ใน Portainer ใช้ Console ของ container `backup` หรือใช้ `docker exec`):

```bash
docker exec <container backup> sh -c 'pg_dump -Fc -f /backups/manual-$(date -u +%Y%m%dT%H%M%SZ).dump'
docker exec <container backup> ls -lh /backups
# คัดลอกไฟล์ออกมาที่เครื่อง
docker cp <container backup>:/backups/<ไฟล์>.dump .
```

### กู้คืน

การกู้คืนแทนที่ข้อมูลปัจจุบันทั้งหมดด้วยข้อมูลในไฟล์ สิ่งที่เกิดหลังเวลาของไฟล์นั้นหายไป

```bash
# 1. หยุด API และเว็บ เพื่อไม่ให้มีใครเขียนข้อมูลระหว่างกู้คืน
docker stop <container api> <container web>

# 2. สำรองสภาพปัจจุบันไว้ก่อน เผื่อเลือกไฟล์ผิด
docker exec <container backup> sh -c 'pg_dump -Fc -f /backups/manual-before-restore-$(date -u +%Y%m%dT%H%M%SZ).dump'

# 3. สร้างฐานข้อมูลใหม่แล้วกู้คืน
docker exec <container backup> sh -c 'dropdb --force SenicPosDb && createdb SenicPosDb && pg_restore --no-owner -d SenicPosDb /backups/<ไฟล์>.dump'

# 4. Start กลับ (หรือกด redeploy ใน Portainer) แล้วรัน smoke test
docker start <container api> <container web>
```

ต้องสร้างฐานข้อมูลใหม่ตามขั้นที่ 3 เสมอ อย่าใช้ `pg_restore --clean` ทับฐานเดิม: ตารางที่ migration รุ่นใหม่กว่าสร้างไว้
จะค้างอยู่ และ API รุ่นใหม่จะ migrate ซ้ำไม่ได้ (พบจากการซ้อม)

เมื่อ API start มันจะ migrate ฐานข้อมูลที่กู้คืนมาให้ตรงกับรุ่นของ image เอง จึงกู้ไฟล์จากรุ่นเก่ากว่าได้

ซ้อมแล้วเมื่อ 27 พฤศจิกายน 2026 บน stack ในเครื่อง: กู้ไฟล์ `predeploy` ของรุ่นก่อนหน้า แล้ว start API รุ่นใหม่
ระบบ migrate ต่อและ smoke test ผ่านครบ ฐานข้อมูลทดสอบมีข้อมูลน้อยมากจึงใช้เวลาไม่ถึงหนึ่งวินาที
**ยังไม่รู้เวลาที่ใช้กับข้อมูลขนาดจริง** ให้ซ้อมอีกครั้งเมื่อมีข้อมูลจริงและจดเวลาไว้
CI ซ้อมกู้คืนลงฐานข้อมูลเปล่าทุกครั้งที่รัน (job `stack`)

### รูปสินค้า

รูปที่ร้านอัปโหลดเก็บใน volume `uploads` ของ container `api` **ไม่อยู่ในไฟล์สำรองของฐานข้อมูล**

- เมื่อตั้งปลายทางนอก server ตามหัวข้อถัดไป `backup-offsite` คัดลอกรูปไปที่โฟลเดอร์ `uploads` ใต้ปลายทางเดียวกันทุก 5 นาที รูปที่ถูกลบในแอปยังอยู่ที่ปลายทาง
- ถ้าไม่ตั้งปลายทาง รูปมีอยู่บน server เครื่องเดียว ถ้าดิสก์เสีย สินค้ายังอยู่ครบจากไฟล์สำรองของฐานข้อมูล แต่รูปหาย ต้องอัปโหลดใหม่
- กู้รูปกลับบน server ใหม่ (หลังสร้าง stack ด้วยตัวแปรชุดเดิม):

```bash
docker compose -p senicpos run --rm --entrypoint sh -v senicpos_uploads:/restore backup-offsite -c \
  'rclone copy "offsite:$BACKUP_S3_BUCKET/$BACKUP_S3_PREFIX/uploads" /restore'
```

### เก็บสำเนานอก server

Container `backup-offsite` คัดลอกไฟล์ `.dump` ทุกไฟล์ไปยังที่เก็บแบบ S3 (AWS S3, Cloudflare R2, Backblaze B2, Wasabi, MinIO และผู้ให้บริการอื่นที่ใช้ API เดียวกัน)
**ปิดอยู่จนกว่าจะตั้ง `BACKUP_S3_BUCKET`** กำหนดปลายทางที่ตัวแปรของ stack ใน Portainer แล้วกด Update the stack:

| ตัวแปร                         | ความหมาย                                                                               |
| ----------------------------- | -------------------------------------------------------------------------------------- |
| `BACKUP_S3_BUCKET`            | ชื่อ bucket ต้องสร้างไว้ก่อน และต้องเป็น private                                               |
| `BACKUP_S3_ACCESS_KEY_ID`     | Access key ควรสร้างเฉพาะสำหรับงานนี้ และเข้าได้เฉพาะ bucket นี้                                |
| `BACKUP_S3_SECRET_ACCESS_KEY` | Secret ของ key ข้างบน                                                                   |
| `BACKUP_S3_ENDPOINT`          | ที่อยู่ S3 ของผู้ให้บริการ เช่น `https://<account>.r2.cloudflarestorage.com` เว้นว่างสำหรับ AWS S3 |
| `BACKUP_S3_REGION`            | AWS S3 ต้องใส่ (เช่น `ap-southeast-1`) ผู้ให้บริการอื่นส่วนใหญ่เว้นว่างได้                           |
| `BACKUP_S3_PROVIDER`          | `AWS`, `Cloudflare`, `Backblaze`, `Wasabi`, `Minio` หรือ `Other` (ค่าเริ่มต้น ใช้ได้กับส่วนใหญ่) |
| `BACKUP_S3_PREFIX`            | โฟลเดอร์ใน bucket ค่าเริ่มต้น `senic-pos` ใช้ชื่อต่างกันถ้าหลายระบบใช้ bucket เดียวกัน               |
| `BACKUP_OFFSITE_KEEP_DAYS`    | ลบสำเนาที่เก่ากว่านี้ ค่าเริ่มต้น 90 วัน ใส่ `0` เพื่อเก็บตลอด                                        |

- ตรวจทุก 5 นาที ไฟล์ที่ส่งแล้วไม่ถูกส่งซ้ำ ไฟล์ใหม่จึงไปถึงปลายทางภายในประมาณ 5 นาทีหลังสำรองเสร็จ
- ถ้าส่งไม่สำเร็จ จะลองใหม่ทุก 5 นาที และ container เป็น unhealthy เมื่อไม่มีการส่งสำเร็จเกิน 30 นาที ดูสาเหตุที่ log ของ `backup-offsite` (ตาราง "ส่งไม่สำเร็จ ดูที่ไหน" ด้านล่าง)
- Container นี้อ่าน volume `db-backups` ได้อย่างเดียว จึงทำไฟล์สำรองในเครื่องเสียไม่ได้
- ไฟล์สำรองมีข้อมูลลูกค้าและรหัสผ่านที่ hash แล้ว และ **ไม่ถูกเข้ารหัสก่อนส่ง** ให้เปิดการเข้ารหัสฝั่งผู้ให้บริการและอย่าเปิด bucket เป็นสาธารณะ
- ยืนยันหลังตั้งค่า: log ของ `backup-offsite` ต้องขึ้น `copying backups to offsite:...` และไฟล์ต้องปรากฏใน bucket

#### ส่งไม่สำเร็จ ดูที่ไหน

ไฟล์สำรองบน server ยังครบ แต่ยังไม่มีสำเนานอก server เปิด log ของ container `backup-offsite` ใน Portainer แล้วหาข้อความในตารางนี้

| ข้อความใน log | สาเหตุ | แก้ที่ |
| --- | --- | --- |
| `SignatureDoesNotMatch` | Secret ไม่ตรงกับ key | `BACKUP_S3_SECRET_ACCESS_KEY` คัดลอกใหม่ให้ครบ ไม่มีช่องว่างหัวท้าย |
| `InvalidAccessKeyId` | ไม่มี key นี้ หรือเป็นของผู้ให้บริการอื่น | `BACKUP_S3_ACCESS_KEY_ID` |
| `AccessDenied` | Key ใช้ได้ แต่ไม่มีสิทธิ์กับ bucket นี้ | ให้สิทธิ์ list, อ่าน, เขียน และลบ ใน bucket ที่ผู้ให้บริการ |
| `NoSuchBucket` | ไม่มี bucket ชื่อนี้ ระบบไม่สร้างให้เอง | สร้าง bucket หรือแก้ `BACKUP_S3_BUCKET` (ใส่ชื่ออย่างเดียว) |
| `the region is wrong; expecting '...'` | Region ไม่ตรง | `BACKUP_S3_REGION` ใส่ค่าที่ log บอกหลังคำว่า expecting |
| `no such host` | ชื่อ host ของ endpoint ผิด หรือ server ออกอินเทอร์เน็ตไม่ได้ | `BACKUP_S3_ENDPOINT` |
| `connection refused` | Port ผิด หรือปลายทางปิดอยู่ | `BACKUP_S3_ENDPOINT` |
| `server gave HTTP response to HTTPS client` | ปลายทางเป็น http แต่ endpoint ไม่ได้ขึ้นต้นด้วย `http://` | `BACKUP_S3_ENDPOINT` |

ถ้า log มีแต่ `is a file not a directory` แปลว่า stack ยังใช้ไฟล์รุ่นก่อน ซึ่งไม่บอกสาเหตุจริง (ข้อความนี้ไม่ได้แปลว่ามีไฟล์ผิด) ดูสาเหตุได้ทันทีโดยไม่ต้อง deploy:

```bash
docker exec senicpos-backup-offsite-1 sh -c \
  'rclone lsf "offsite:$BACKUP_S3_BUCKET/$BACKUP_S3_PREFIX/" --retries 1 --low-level-retries 1'
```

แก้ตัวแปรของ stack แล้วกด Update the stack container จะเป็น healthy ภายใน 5 นาทีหลังคัดลอกสำเร็จ

ดึงไฟล์จากปลายทางกลับมาเมื่อ server เดิมใช้ไม่ได้ (รันบน server ใหม่ที่สร้าง stack ด้วยตัวแปรชุดเดิมแล้ว):

```bash
# ดูว่ามีไฟล์อะไรอยู่ที่ปลายทาง
docker compose -p senicpos run --rm --entrypoint sh backup-offsite -c \
  'rclone lsl "offsite:$BACKUP_S3_BUCKET/$BACKUP_S3_PREFIX"'

# ดึงไฟล์ที่ต้องการลง volume db-backups แล้วกู้คืนตามขั้นตอนด้านบน
docker compose -p senicpos run --rm --entrypoint sh -v senicpos_db-backups:/restore backup-offsite -c \
  'rclone copy "offsite:$BACKUP_S3_BUCKET/$BACKUP_S3_PREFIX" /restore --include "scheduled-20261128T*.dump"'
```

ซ้อมแล้วกับที่เก็บ S3 จำลอง: ตั้งปลายทาง ไฟล์ไปถึงและ checksum ตรงกัน ดึงกลับมากู้คืนลงฐานข้อมูลเปล่าได้ และเมื่อปลายทางล่ม ไฟล์ในเครื่องไม่เสีย
ยังไม่ได้ลองกับผู้ให้บริการจริงรายใด

## Rollback

ใช้เมื่อรุ่นที่เพิ่ง deploy มีปัญหา

1. ใน Portainer แก้ตัวแปร `IMAGE_TAG` ของ stack เป็น tag ของรุ่นก่อนหน้า (`sha-...` ดูได้จากบรรทัด `Before:` ใน log ของ run Jenkins ล่าสุด,
   ประวัติของ workflow Deploy หรือชื่อไฟล์ `predeploy-*`; release ที่ build ก่อนย้ายมา Harbor ต้องตั้ง `IMAGE_REGISTRY` กลับด้วย) แล้วกด **Pull and redeploy**
2. เปิด `/health` ดูว่า `version` เป็นรุ่นเก่าแล้ว และรัน smoke test
3. Revert commit ที่มีปัญหาใน `main` ด้วย ไม่เช่นนั้นการ deploy ครั้งถัดไปจะนำรุ่นที่มีปัญหากลับมา

**Rollback ไม่ย้อนฐานข้อมูล** รุ่นเก่าจะทำงานกับฐานข้อมูลที่ถูก migrate ไปแล้ว ซึ่งใช้ได้ตราบที่ทำตามกติกาด้านล่าง
ถ้ารุ่นใหม่ทำข้อมูลเสีย ให้กู้คืนจากไฟล์ `predeploy-*` ของการ deploy ครั้งนั้นตามหัวข้อ "กู้คืน"
โดยยอมเสียข้อมูลที่เกิดหลังจากนั้น (บิลที่ขายระหว่างนั้นต้องบันทึกใหม่)

**Rollback ไปรุ่นก่อนมีรหัสร้าน:** รุ่นนั้นรับเฉพาะ tenant id ตอน login รหัสร้านที่เครื่องจำไว้จึงใช้ login ไม่ได้
ให้แจ้งผู้ใช้พิมพ์ tenant id แทน (ค่า `BOOTSTRAP_TENANT_ID` หรือ tenant id ที่ platform บันทึกไว้) session ที่เปิดอยู่ใช้งานได้ต่อ
และรหัสร้านเดิมกลับมาใช้ได้เมื่อ deploy รุ่นใหม่อีกครั้ง

ซ้อมแล้วเมื่อ 27 พฤศจิกายน 2026 บน stack ในเครื่อง: deploy รุ่นก่อนหน้า → อัปเกรดเป็นรุ่นที่มี migration ใหม่ →
rollback ด้วย `IMAGE_TAG` รุ่นก่อนหน้าทำงานกับฐานข้อมูลที่ migrate แล้วได้ smoke test โหมดเต็มผ่านทุกข้อที่รุ่นนั้นมี
ยังไม่ได้ซ้อมผ่าน Portainer จริง

### กติกาของ migration

Migration ทุกตัวต้องทำให้ **โค้ดรุ่นก่อนหน้าหนึ่งรุ่นยังทำงานได้กับฐานข้อมูลใหม่** เพื่อให้ rollback ได้โดยไม่ต้องกู้ข้อมูล

- **ทำได้ในรุ่นเดียว:** เพิ่มตาราง, เพิ่มคอลัมน์ที่เป็น null ได้หรือมีค่าเริ่มต้น, เพิ่ม index
- **ต้องแบ่งเป็นสองรุ่น:** ลบหรือเปลี่ยนชื่อคอลัมน์หรือตาราง, เปลี่ยนชนิดข้อมูล, เพิ่ม `NOT NULL` ให้คอลัมน์เดิม
  รุ่นแรกให้โค้ดเลิกใช้ของเก่า (และเขียนทั้งของเก่าและใหม่ถ้าจำเป็น) รุ่นถัดไปจึงลบของเก่า
- อย่าแก้ migration ที่ deploy ไปแล้ว ให้เพิ่มตัวใหม่เสมอ
- Migration ที่แก้ข้อมูลจำนวนมากให้ทดสอบกับสำเนาของข้อมูลจริงก่อน เพราะ API จะไม่รับงานจนกว่า migration จะจบ

## Portainer ที่เข้าจากอินเทอร์เน็ตไม่ได้

ถ้า GitHub Actions เรียก Portainer ไม่ได้ มี 2 ทาง:

- ใช้ self-hosted runner ในเครือข่ายเดียวกับ Portainer (แก้ `runs-on` ของ job `deploy`)
- ไม่ต้องให้ GitHub เรียกเข้ามา: ใน stack เปิด **GitOps updates** เลือก Mechanism เป็น **Polling** เปิด **Re-pull image** และ **Force redeployment**
  Portainer จะดึง image `latest` เองตามรอบเวลา วิธีนี้ไม่ต้องตั้ง secret ของ Portainer ใน GitHub run จะมี job "Nothing was deployed" ซึ่งหมายถึง GitHub ไม่ได้ deploy ให้ตรวจเวอร์ชันที่รันอยู่จาก `/health` เอง

## ทดสอบ stack ในเครื่อง

```bash
# build image ด้วยชื่อที่ stack ใช้
docker build -t ghcr.io/picthaisky/senic-pos-saas-system-api:local backend
docker build -t ghcr.io/picthaisky/senic-pos-saas-system-web:local frontend

# คัดลอก stack.env.example เป็นไฟล์นอก repo ใส่ค่าจริง และตั้ง IMAGE_TAG=local
docker compose -p senicpos-local --env-file /path/to/stack.env -f deploy/docker-compose.yml up -d --wait

# เลิกใช้และลบข้อมูล
docker compose -p senicpos-local --env-file /path/to/stack.env -f deploy/docker-compose.yml down -v
```

บน `localhost` เบราว์เซอร์ยอมรับ cookie แบบ `Secure` ผ่าน HTTP จึง login ได้ตามปกติ

## ทดสอบโหลด

`deploy/load-test.mjs` วัดว่า stack ทำงานอย่างไรเมื่อมีข้อมูลขนาดร้านที่ขายดี: นำเข้าสินค้า ขายพร้อมกันหลายเครื่อง แล้ววัดหน้าจอที่อ่านข้อมูลทั้งหมด (dashboard, รายงาน, รายการ)

**สคริปต์นี้เติมสินค้าและบิลหลายพันรายการลงในร้าน** ใช้กับ stack ที่สร้างเพื่อการนี้เท่านั้น (ตามหัวข้อ "ทดสอบ stack ในเครื่อง") ห้ามใช้กับ production สคริปต์ไม่เริ่มถ้าไม่ตั้ง `LOAD_CONFIRM`

```bash
LOAD_URL=http://localhost:8080 LOAD_TENANT_ID=... LOAD_EMAIL=... LOAD_PASSWORD=... \
LOAD_CONFIRM=this-stack-is-disposable LOAD_ITEMS=5000 LOAD_ORDERS=20000 node deploy/load-test.mjs
```

ผลที่วัดไว้และข้อสรุปอยู่ใน `docs/project/09-improvement-plan.md` หัวข้อระยะ D ตัวเลขขึ้นกับเครื่องที่รัน ใช้เทียบก่อนและหลังการแก้บนเครื่องเดียวกัน ไม่ใช่ตัวเลขของ server จริง

## ตรวจว่า stack ใช้งานได้ (smoke test)

`deploy/smoke-test.mjs` ตรวจ stack ที่รันอยู่ผ่านที่อยู่สาธารณะของมัน ไม่ต้องติดตั้งอะไรเพิ่มนอกจาก Node

```bash
# โหมดอ่านอย่างเดียว (ค่าเริ่มต้น): ไม่แก้ข้อมูล ใช้กับ production ได้
SMOKE_URL=https://pos.example.com \
SMOKE_TENANT_ID=... SMOKE_EMAIL=... SMOKE_PASSWORD=... node deploy/smoke-test.mjs

# โหมดเต็ม: สร้างสินค้า ลูกค้า และบิล ใช้กับ stack ทดสอบเท่านั้น
SMOKE_MODE=full SMOKE_URL=http://localhost:8080 ... node deploy/smoke-test.mjs
```

ถ้าไม่ใส่บัญชี จะตรวจเฉพาะส่วนที่ไม่ต้อง login (หน้าเว็บ, `/health`, การบังคับ login)
CI รันโหมดเต็มและ test ในเบราว์เซอร์กับ stack ที่ build จาก commit นั้นทุกครั้ง (job `stack` ใน `ci.yml`)

## ข้อจำกัดที่ควรรู้

- **API รันได้ instance เดียว** ใน stack นี้: มัน migrate ฐานข้อมูลเองตอน start และคิวของ push notification กับ SignalR อยู่ใน memory
- **มี downtime สั้น ๆ ตอน deploy** ระหว่างที่ container ถูกสร้างใหม่ หน้าขายยังทำงานต่อแบบออฟไลน์และส่งบิลเมื่อระบบกลับมา
- **Log แรกของ API บนฐานข้อมูลใหม่** จะมี error เรื่อง `__EFMigrationsHistory` หนึ่งครั้ง เป็นการตรวจว่ามีตารางหรือยัง ไม่ใช่ปัญหา

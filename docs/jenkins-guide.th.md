# คู่มือ Jenkins ของ Senic POS: GitHub → Jenkins → Harbor → Portainer

คู่มือนี้สำหรับคนที่ตั้งค่า job ของ Senic POS ใน Jenkins, Harbor และ Portainer และสำหรับคนที่ขึ้น release ของ POS
(นักพัฒนา และคนที่อนุมัติการขึ้น production) อ่านคู่กับหัวข้อ *Release ด้วย Jenkins* ใน [deploy/README.md](../deploy/README.md)
(รายละเอียดของ stack, สำรองและกู้คืน, Rollback) และคู่มือ Jenkins ของ platform (`senic-tenants-platform/docs/jenkins-guide.th.md`)
ซึ่งตั้ง Jenkins, Harbor และ Portainer ชุดที่ทุก product ใช้ร่วมกัน

ที่อยู่ของ server และ secret ทุกตัวอยู่ใน Jenkins, Harbor, Portainer และ GitHub เท่านั้น ห้ามใส่ใน repository นี้
คู่มือจึงใช้ชื่อแทน: `<jenkins>`, `<harbor>`, `<project>` (ชื่อ project ใน Harbor), `<portainer>`, `<pos>` (โดเมนสาธารณะของ POS)

> **สถานะ:** ไฟล์ของ pipeline (`Jenkinsfile`, `deploy/jenkins/`) อยู่บน `main` แล้ว ใน repository นี้ยังไม่มีบันทึกว่าขั้น
> Approve และ Deploy ของ POS เคยรันกับ Portainer ตัวจริง ครั้งแรกที่เปิด deploy ให้ทำตามข้อ 5 ทีละขั้น และถ้าสิ่งที่เห็นบนระบบจริง
> ไม่ตรงกับคู่มือ ให้แก้คู่มือนี้และ [deploy/README.md](../deploy/README.md) ไปพร้อมกัน

## 1. สรุปก่อนเริ่ม

| เรื่อง | Senic POS | ต่างจาก product อื่น |
| --- | --- | --- |
| ใครเริ่ม run | **Jenkins เริ่มเอง** เมื่อมี commit ใหม่บน `main` (webhook ของ GitHub หรือถามเองทุก 5 นาที) | Accounting: คนกด Build Now |
| Jenkins ทำอะไร | ตรวจไฟล์ deploy, test ของ backend และ frontend, build image 2 ตัว, publish ขึ้น Harbor (เฉพาะ `main`) แล้วรอคนอนุมัติและ deploy | Accounting: build และ publish อย่างเดียว |
| ตัวแปรที่เปิดให้ Jenkins deploy | `SENIC_POS_HEALTH_URL` | platform: `SENIC_PLATFORM_URL`, Billing: `SENIC_BILLING_HEALTH_URL`, Accounting: ไม่มี |
| ถ้ายังไม่เปิด | `main` publish แล้วจบด้วย `sha-<12> published, not deployed` | เหมือนกันทุก product |
| ใครอนุมัติ | user หรือ group ใน `SENIC_DEPLOY_APPROVERS` (รอได้ 4 ชั่วโมง) | ตัวแปรเดียวกันทุก product |
| ยืนยันผลอย่างไร | `GET https://<pos>/health` ตอบ 200 และ JSON มี `"version": "sha-<12>"` ของ release นั้น | Accounting ดู header `X-App-Version` |
| check ที่ Jenkins ไม่รัน | *Integration contract* และ *Stack end-to-end* (smoke test, backup, browser tests) ของ `ci.yml` | |

```text
GitHub: merge เข้า main (เจ้าของระบบ)
   |  webhook https://<jenkins>/github-webhook/ หรือ Jenkins ถามเองทุก 5 นาที
   v
Jenkins (Jenkinsfile)   Prepare → Deployment files → Backend → Frontend → Images → Scan (เลือกได้) → Publish
   |  เฉพาะ main
   v
Harbor                  <harbor>/<project>/senic-pos-saas-system-{api,web}:sha-<12>
   |  คนใน SENIC_DEPLOY_APPROVERS กด Deploy (Approve รอได้ 4 ชั่วโมง)
   v
Portainer               stack senicpos: ตั้ง IMAGE_REGISTRY และ IMAGE_TAG แล้ว redeploy จาก Git
                        postgres → backup-before-deploy (dump) → api (migrate ตอน start) → web
   v
https://<pos>/health    ต้องตอบ 200 และ version เป็น sha-<12> นั้น ภายใน 15 นาที
```

ขั้นของ pipeline ตามลำดับ (ชื่อตามที่เห็นใน Jenkins):

| ขั้น | ทำอะไร | รันเมื่อ |
| --- | --- | --- |
| Prepare | คำนวณ tag `sha-<12>` ตรวจว่าตัวแปรของ Jenkins ครบและถูกรูปแบบ ตัดสินว่า deploy ถูกเปิดหรือไม่ | ทุกครั้ง |
| Deployment files | `node --test deploy/portainer.test.mjs deploy/compose.test.mjs deploy/jenkins.test.mjs deploy/web-headers.test.mjs`, `sh -n deploy/jenkins/in-container.sh` และ `docker compose -f deploy/docker-compose.yml config --quiet` | ทุกครั้ง |
| Backend | `dotnet test --configuration Release` กับ PostgreSQL 16 ที่สร้างเฉพาะ run นั้นบน network ของ run นั้น แล้วลบทิ้ง | ทุกครั้ง |
| Frontend | `npm ci`, `npm run lint`, `npm run format:check`, `npm test`, `npm run build`, `npm run check:bundle`, `npm run check:pwa` | ทุกครั้ง |
| Images | build `-api` และ `-web` จากสำเนาของ checkout ที่เก็บไว้ก่อน check ตัวแรกรัน (`docker build --pull`) | ทุกครั้ง |
| Scan | สแกนทั้ง 2 image ด้วย Trivy | เมื่อเปิด `SCAN_IMAGES` |
| Publish | push ขึ้น Harbor tag ที่มีแล้วไม่ถูกแทนที่ | เฉพาะ `main` |
| Approve | รอคนกด **Deploy** สูงสุด 4 ชั่วโมง ไม่ถือ executor ระหว่างรอ | `main` ที่เปิด deploy แล้ว และ `DEPLOY` เปิด |
| Deploy | `node deploy/portainer.mjs deploy` แล้ว `node deploy/portainer.mjs wait-healthy` | หลังอนุมัติ |

ขั้น *Prepare* ถึง *Publish* อยู่ในกลุ่ม *Checks and images* ซึ่งมี timeout 90 นาที ขั้น *Deploy* มี timeout 60 นาที
ทุกเครื่องมือ (Node, .NET) รันใน container ผ่าน [deploy/jenkins/in-container.sh](../deploy/jenkins/in-container.sh) Jenkins ต้องมีแค่ git และ docker CLI

## 2. สิ่งที่ต้องมีก่อน

1. **Jenkins, Harbor และ Portainer ที่ตั้งตามคู่มือของ platform แล้ว** (ข้อ 3 ของ `senic-tenants-platform/docs/jenkins-guide.th.md`):
   project ใน Harbor, robot สำหรับ push และ pull, กฎ tag immutability `sha-*`, registry ของ Harbor ใน Portainer,
   user ของ Jenkins ใน Portainer และ access token ของมัน, credential ทั้งสามตัวและตัวแปร `SENIC_IMAGE_REGISTRY` ใน Jenkins
   ถ้า platform publish ขึ้น Harbor ได้แล้ว ส่วนนี้ครบแล้ว ไม่ต้องสร้างใหม่ ข้อ 3 ของคู่มือนี้บอกเฉพาะส่วนที่ POS ต้องเพิ่ม
2. **Docker Engine 26 ขึ้นไป** บน host ของ Jenkins (`docker version --format '{{.Server.Version}}'`)
   `in-container.sh` mount เฉพาะบางส่วนของ volume ของ Jenkins ซึ่ง Docker รุ่นเก่ากว่าทำไม่ได้
3. **`Jenkinsfile` และ `deploy/jenkins/` อยู่บน `main`** ของ `picthaisky/senic-pos-saas-system` (อยู่แล้ว)
4. **stack ของ POS มีอยู่ใน Portainer และสร้างจาก Git ของ repository นี้** (`deploy/docker-compose.yml`, `refs/heads/main`)
   ชื่อเริ่มต้นคือ `senicpos` ถ้ายังไม่มี ทำตาม *ขั้นที่ 1* ถึง *ขั้นที่ 3* ใน [deploy/README.md](../deploy/README.md) ก่อน
   stack ที่สร้างแบบ *Web editor* (ไม่ใช่ Git) Jenkins redeploy ไม่ได้
5. **network `senic-internal` มีอยู่บน host** (*สิ่งที่ต้องมีก่อน* ใน [deploy/README.md](../deploy/README.md)) ไม่มีแล้ว stack ไม่ start
6. **ผลของ GitHub Actions ใช้ได้จริง**: Jenkins ไม่รัน *Integration contract* และ *Stack end-to-end* check เหล่านี้นับเฉพาะเมื่อ
   run ของ `ci.yml` เขียวจริง ถ้า Actions ไม่ทำงาน (เช่น บัญชีติดเรื่องการชำระเงิน job จะไม่เริ่มเลย) ต้องรันเองก่อน release (ข้อ 6.1)

## 3. ตั้งค่าครั้งแรก

### 3.1 Jenkins: credential

ใช้ 3 ตัวเดียวกับ platform (สร้างตามข้อ 3.3 ของคู่มือ platform) id ต้องตรงทุกตัวอักษรเพราะ `Jenkinsfile` อ้างด้วย id:

| ID | Kind | POS ใช้ที่ | ต้องทำเพิ่มสำหรับ POS |
| --- | --- | --- | --- |
| `github-pat` | Username with password | หน้า job (ข้อ 3.3) ตอนดึงโค้ด | token ต้องอ่าน `senic-pos-saas-system` ได้ ดูด้านล่าง |
| `harbor-robot-push` | Username with password | ขั้น *Publish* | ไม่มี: robot มีสิทธิ์ทั้ง project |
| `portainer-api-key-prod` | Secret text | ขั้น *Deploy* | user ของ token ต้องจัดการ stack `senicpos` ได้ (ข้อ 3.5) |

**`github-pat`**: ถ้าเป็น fine-grained token ที่จำกัดเฉพาะ repository ของ platform ให้เพิ่ม `senic-pos-saas-system` ใน
*Repository access* ของ token (เจ้าของเดียวกัน `picthaisky` สิทธิ์ *Contents* อ่าน และ *Metadata* อ่าน เท่านั้น)
repository นี้เป็น public จึง clone ได้แม้ไม่มี credential แต่ใช้ credential ที่มีชื่อชัดดีกว่า
`Jenkinsfile` มีชื่อนี้ใน `GIT_CREDENTIALS` แต่ไม่ได้ใช้เอง ค่าที่ใช้จริงคือที่เลือกในหน้า job

### 3.2 Jenkins: ตัวแปร

ตั้งที่ **Manage Jenkins → System → Global properties → Environment variables**

ที่ใช้ร่วมกับ product อื่น (ตั้งไว้แล้วถ้า platform ใช้งานอยู่):

| ชื่อ | ค่า | POS ต้องใช้เมื่อ |
| --- | --- | --- |
| `SENIC_IMAGE_REGISTRY` | host ของ registry ตามด้วยชื่อ project ตัวพิมพ์เล็กทั้งหมด เช่น `harbor.example.com/senic` ไม่มี `https://` และไม่ใช่ URL ของหน้าใน Harbor | ทุก run ของ `main` |
| `SENIC_IMAGE_REGISTRY_INSECURE` | `true` เฉพาะ registry ที่ตอบผ่าน HTTP ธรรมดา | ไม่บังคับ |
| `SENIC_PORTAINER_URL` | ที่อยู่ Portainer **ภายในเครือข่าย** | เมื่อเปิด deploy |
| `SENIC_DEPLOY_APPROVERS` | user หรือ group ของ Jenkins ที่กด Deploy ได้ คั่นด้วย `,` | เมื่อเปิด deploy |
| `SENIC_HEALTH_TIMEOUT_SECONDS` | เวลารอ `/health` รายงาน release ใหม่ (วินาที) ไม่ตั้ง: 900 | ไม่บังคับ |

เฉพาะ POS:

| ชื่อ | ค่า |
| --- | --- |
| `SENIC_POS_HEALTH_URL` | ที่อยู่ health เต็ม `https://<pos>/health` **ตั้งแล้วเท่ากับเปิดให้ Jenkins deploy POS** ไม่ตั้ง: `main` publish อย่างเดียว ต้องเรียกถึงได้จาก host ของ Jenkins |
| `SENIC_POS_STACK_NAME` | ชื่อ stack ถ้าไม่ใช่ `senicpos` |
| `SENIC_POS_STACK_ID` | เลข id ของ stack (จาก URL ของหน้า stack) เมื่อมี stack ชื่อซ้ำกัน ต้องเป็นตัวเลข |

**ตอนเริ่มอย่าตั้ง `SENIC_POS_HEALTH_URL`** ตั้งเมื่อถึงข้อ 5 เท่านั้น ขั้น *Prepare* ตัดสินแบบนี้:

* ไม่มี `SENIC_POS_HEALTH_URL`: ไม่ deploy (ไม่ว่า `SENIC_PORTAINER_URL` จะตั้งไว้หรือไม่ เพราะตัวนั้นใช้ร่วมทุก product)
* มี `SENIC_POS_HEALTH_URL` แต่ไม่มี `SENIC_PORTAINER_URL`: run fail (`The deploy is only partly set up`)
* มีทั้งสองตัว แต่ไม่มี `SENIC_DEPLOY_APPROVERS`: run fail (`SENIC_DEPLOY_APPROVERS is not set in Jenkins`)
* ครบทั้งสามตัว: เปิด deploy

### 3.3 Jenkins: สร้าง job

ในหน้า **New Item**:

| ช่อง | ค่า |
| --- | --- |
| Enter an item name | `senic-pos` (ชื่อ workspace ตามชื่อนี้ ห้ามมีช่องว่าง) |
| Select an item type | **Pipeline** (ห้ามเลือก Multibranch Pipeline หรือ Organization Folder) |

กด **OK** แล้วตั้งค่าในหน้า Configure:

ส่วน **General**:

* Description: `Senic POS: test, build, publish ขึ้น Harbor และ deploy หลังอนุมัติ (docs/jenkins-guide.th.md)`
* ช่องอื่นปล่อยว่าง `Jenkinsfile` ตั้งเองแล้ว: เก็บ run ล่าสุด 30 run, ห้ามรันซ้อน (*Do not allow concurrent builds*)
  และพารามิเตอร์ `DEPLOY` กับ `SCAN_IMAGES`

**Triggers**: ไม่ต้องติ๊กเอง `Jenkinsfile` ประกาศ `githubPush()` และ `pollSCM('H/5 * * * *')` ไว้ Jenkins จะตั้งให้หลัง run แรก
อย่าแก้ในหน้านี้ ค่าใน `Jenkinsfile` จะเขียนทับทุก run

ส่วน **Pipeline**:

| ช่อง | ค่า |
| --- | --- |
| Definition | *Pipeline script from SCM* |
| SCM | *Git* |
| Repository URL | `https://github.com/picthaisky/senic-pos-saas-system.git` |
| Credentials | `github-pat` (ข้อ 3.1) |
| Branch Specifier | `*/main` เท่านั้น |
| Script Path | `Jenkinsfile` |
| Lightweight checkout | ติ๊กได้ |

กด **Save**

**ห้ามให้ job นี้ build branch อื่น, pull request หรือ fork** repository นี้เป็น public: `Jenkinsfile` จาก fork จะรันบน host ของ production (ข้อ 8)

### 3.4 Harbor

ไม่ต้องสร้าง project ใหม่ image ของ POS อยู่ใน project เดียวกับ product อื่น:

```text
<harbor>/<project>/senic-pos-saas-system-api:sha-<12>
<harbor>/<project>/senic-pos-saas-system-web:sha-<12>
```

ไม่มี tag `latest` robot ของ Jenkins (push) และของ Portainer (pull) มีสิทธิ์ทั้ง project จึงใช้กับ repository ทั้งสองได้ทันที
ตรวจว่ากฎ **Tag Immutability** `sha-*` ครอบคลุม repository `**` (`Jenkinsfile` ถามก่อน push แต่มีแต่ Harbor ที่บังคับได้จริง)

### 3.5 Portainer

stack เองไม่ต้องแก้ตอนนี้ Jenkins ตั้ง `IMAGE_REGISTRY` และ `IMAGE_TAG` ให้ตอน deploy และส่งตัวแปรอื่นของ stack กลับไปตามเดิม

1. **ให้ user ของ Jenkins จัดการ stack นี้ได้**: **Stacks → senicpos → Access control** เพิ่ม user ที่ถือ `portainer-api-key-prod`
   (เช่น `jenkins-deployer` ตามคู่มือ platform) ถ้า user นั้นเห็น stack แต่ไม่เห็นตัวแปรของมัน Jenkins จะไม่ deploy
   (`Portainer answered without the variables of stack`) เพราะการส่งรายการว่างกลับไปจะลบ secret ของ stack
2. **ให้ environment ของ stack ใช้ registry ของ Harbor ได้**: **Environments → [environment] → Registries → Manage access**
3. **จดเลข id ของ stack** (ใน URL ของหน้า stack) ใช้เป็น `SENIC_POS_STACK_ID` เมื่อมีชื่อซ้ำเท่านั้น
4. **อย่าลบ registry ของ GHCR** (ถ้าเพิ่มไว้ตาม *ขั้นที่ 1* ของ [deploy/README.md](../deploy/README.md)) release ก่อนย้ายมา Harbor อยู่ที่นั่น
   และเป็นทางกลับ (ข้อ 7)
5. **GitOps updates (webhook หรือ polling) ของ stack** ปิดในข้อ 5 พร้อมกับทาง deploy ของ GitHub

### 3.6 GitHub

* **webhook (ไม่บังคับ)**: ไม่มี webhook Jenkins ก็พบ commit ใหม่ของ `main` เองภายใน 5 นาที ถ้าต้องการให้เริ่มทันที
  ใน repository: **Settings → Webhooks → Add webhook**
  * Payload URL: `https://<jenkins>/github-webhook/` (มี `/` ปิดท้าย)
  * Content type: `application/json`
  * Secret: ค่าสุ่ม ใส่ค่าเดียวกันใน **Manage Jenkins → System → GitHub → Advanced** (ถ้า platform ตั้งไว้แล้ว ใช้ค่าเดิม)
  * Events: *Just the push event*
* **ทาง deploy ของ GitHub ยังไม่ต้องปิดตอนนี้** ระหว่างที่ Jenkins publish อย่างเดียว (ข้อ 4) แต่ต้องปิดก่อนเปิด deploy ของ Jenkins (ข้อ 5 ขั้นที่ 2)
* workflow `Deploy` ([deploy.yml](../.github/workflows/deploy.yml)) build และ push ขึ้น GHCR **ให้คงไว้** (RD-3):
  Harbor อยู่บน host ของ production GHCR จึงเป็นสำเนาของ image ที่อยู่นอก host

## 4. run แรก: publish อย่างเดียว

ทำขณะที่ Jenkins ยังไม่มี `SENIC_POS_HEALTH_URL` ขั้นนี้ไม่แตะ production

1. **Jenkins → senic-pos → Build Now** (run แรกไม่มีปุ่ม *Build with Parameters* เพราะ Jenkins ยังไม่ได้อ่านพารามิเตอร์จาก `Jenkinsfile`)
   ควรรันนอกเวลาขาย build ใช้ CPU, memory และ disk ของ host เดียวกับ production
2. บรรทัดแรกของ *Prepare* บอกว่า run นี้เป็น release หรือไม่:

   ```text
   sha-<12>: a release of main
   ```

   ถ้าเห็น `checks only, nothing is published` แปลว่า Jenkins ไม่ได้มองว่าเป็น `main` (ตรวจ Branch Specifier ในข้อ 3.3)
3. run สำเร็จจะมีคำอธิบาย `sha-<12> published, not deployed` และใน log ของ *Publish*:

   ```text
   Not deployed: the deploy is not set up in Jenkins. Set IMAGE_REGISTRY=<harbor>/<project> and IMAGE_TAG=sha-<12> in the stack to run this release (deploy/README.md).
   ```

4. ตรวจใน Harbor: project มี repository `senic-pos-saas-system-api` และ `senic-pos-saas-system-web` และทั้งสองมี tag `sha-<12>` เดียวกัน

ถ้า fail ดูข้อ 9 หลังจากนี้ทุก commit ใหม่บน `main` จะ publish เองโดยไม่ต้องกด

## 5. เปิดให้ Jenkins deploy (ครั้งเดียว)

ลำดับตาม RD-3: เปิด deploy ทีละ product **platform ก่อน แล้วจึง POS** และแต่ละ product ต้องอ่านรุ่นของ Portainer,
จดเวอร์ชันที่รันอยู่และ registry ของมันเป็นทางกลับ (ห้ามใช้ `latest`) และระบุคนอนุมัติก่อน
ตาม SD-1 เจ้าของระบบต้องยืนยันเงื่อนไขของการมี Jenkins บน host ของ production ก่อน Jenkins deploy product ใดเป็นครั้งแรก (ข้อ 8)

1. **ตรวจ run ล่าสุดของ `main`** ใน Jenkins เป็น `sha-<12> published, not deployed` และ image ครบใน Harbor (ข้อ 4)
2. **ปิดทาง deploy ของ GitHub ก่อน** ให้ GitHub หรือ Jenkins deploy ได้ทางเดียวเท่านั้น:
   * ลบ `PORTAINER_API_KEY` และ `PORTAINER_WEBHOOK_URL` ออกจาก GitHub **ทั้งใน repository secrets** (**Settings → Secrets and variables → Actions**)
     **และใน environment `production`** (**Settings → Environments → production**) ตรวจทั้งสองที่ `deploy.yml` อ่านได้จากทั้งคู่
   * ใน Portainer ปิด **GitOps updates** ของ stack (ทั้ง webhook และ polling)

   ถ้าเปิดไว้ทั้งสองทาง GitHub จะตั้ง `IMAGE_TAG` ของ commit ใหม่ขณะที่ `IMAGE_REGISTRY` ของ stack ชี้ไปที่ Harbor แล้ว
   ซึ่ง image นั้นอาจยังไม่ถูก publish หลังปิด run ของ `Deploy` บน GitHub จะยัง push ขึ้น GHCR และมี job **"Nothing was deployed"** ซึ่งถูกต้อง
3. **จดทางกลับ**:

   ```bash
   curl -s https://<pos>/health          # {"status":"healthy",...,"version":"sha-<12>"}
   ```

   และใน **Stacks → senicpos → Environment variables** จดค่า `IMAGE_TAG` และ `IMAGE_REGISTRY`
   (ไม่ได้ตั้ง `IMAGE_REGISTRY` = `ghcr.io/picthaisky` ตามค่าเริ่มต้นของ `deploy/docker-compose.yml`)
   ถ้า stack ไม่ได้ตั้ง `IMAGE_TAG` มันรัน `latest` ของ GHCR ซึ่งเปลี่ยนได้ ทางกลับคือ `sha-<12>` ที่อ่านได้จาก `/health` ไม่ใช่ `latest`
4. **ตรวจ Portainer**: ข้อ 3.5 ขั้นที่ 1 และ 2 ทำแล้ว
5. **ตั้งตัวแปรใน Jenkins** ตามลำดับนี้: `SENIC_PORTAINER_URL` (ถ้ายังไม่มี), `SENIC_DEPLOY_APPROVERS` (ถ้ายังไม่มี)
   แล้ว `SENIC_POS_HEALTH_URL` เป็นตัวสุดท้าย (และ `SENIC_POS_STACK_NAME` หรือ `SENIC_POS_STACK_ID` ถ้าจำเป็น)
6. **ดูว่า release แรกจะปล่อยอะไร**: Jenkins deploy commit ล่าสุดของ `main` ถ้า `version` ที่จดในขั้นที่ 3 ไม่ใช่ commit นั้น
   การ deploy ครั้งนี้จะปล่อยทุก commit ระหว่างนั้นด้วย รวม migration ที่ยังไม่เคยขึ้น production ตรวจก่อน (`git log`)
7. **นอกเวลาขาย**: **Jenkins → senic-pos → Build with Parameters** เปิด `DEPLOY` แล้วกด **Build**
   image ที่ publish แล้วจะไม่ถูก push ซ้ำ (`is already published and stays as it is.`)
8. เมื่อ run หยุดที่ *Approve* ทำตามข้อ 6.3 (ตรวจ backup และ disk) แล้วกด **Deploy**
9. ดูให้ครบ:
   * log ของ *Deploy* มีบรรทัดนี้ **เก็บบรรทัด `Before:` ไว้ทุกครั้ง** มันคือค่าที่ใช้ย้อนกลับ

     ```text
     Redeployed stack "senicpos" (id <n>). Variables updated: IMAGE_REGISTRY, IMAGE_TAG. Before: IMAGE_TAG sha-<เดิม>, IMAGE_REGISTRY <เดิม>.
     ```

     (`not set` = stack ไม่ได้ตั้งตัวนั้นไว้)
   * `Healthy, running version sha-<12>.` และคำอธิบายของ run เป็น `sha-<12> deployed`
   * ตัวแปรอื่นของ stack ใน Portainer ยังครบเท่าเดิม
   * มี dump ก่อน deploy ไฟล์ใหม่ `predeploy-<เวลา UTC>-sha-<12>.dump` (ข้อ 6.4)
   * Portainer ใช้เวลาตอบนานเท่าไร (จด timestamp ใน log) เพื่อใช้ประกอบเมื่อเห็น `The outcome is unknown` ครั้งหน้า

หลังจากนี้ release ถัดไปของ POS ขึ้นผ่าน Jenkins ตามข้อ 6

**ทางเลือกระหว่างที่ยังไม่เปิด deploy**: หลังปิดทางของ GitHub (ขั้นที่ 2) คน deploy เองได้โดยตั้ง `IMAGE_REGISTRY=<harbor>/<project>`
และ `IMAGE_TAG=sha-<12>` ใน stack แล้วกด **Pull and redeploy** พร้อม **Re-pull image** ตามข้อความของ *Publish* ในข้อ 4

## 6. ขึ้น release ประจำ

### 6.1 นักพัฒนา: ก่อน merge

Jenkins รันเฉพาะ `main` การตรวจ branch และ pull request เป็นงานของ GitHub Actions ([ci.yml](../.github/workflows/ci.yml))

1. เปิด pull request แล้วรอ check ทั้ง 5 ตัว: *Backend tests*, *Frontend checks*, *Integration contract*, *Deployment files*, *Stack end-to-end*
2. **check ต้องเขียวจริง ไม่ใช่แค่มี run** อย่า merge pull request ที่ check ไม่ผ่านหรือไม่ได้รัน
3. ถ้า Actions ไม่ทำงาน รันบน commit เดียวกันในเครื่อง:

   ```bash
   cd backend && dotnet test --configuration Release
   cd frontend && npm ci && npm run lint && npm run format:check && npm test && npm run build && npm run check:bundle && npm run check:pwa
   node --test deploy/*.test.mjs
   node deploy/contract-check.mjs        # Integration contract
   ```

   *Stack end-to-end* ไม่มีคำสั่งเดียว ให้ทำตาม job `stack` ใน `ci.yml` บน stack ทิ้งได้ในเครื่อง
   (*ทดสอบ stack ในเครื่อง* และ *ตรวจว่า stack ใช้งานได้ (smoke test)* ใน [deploy/README.md](../deploy/README.md)) ห้ามรันบน host ของ production
4. migration ทุกตัวต้องทำตาม *กติกาของ migration* ใน [deploy/README.md](../deploy/README.md) เพื่อให้ย้อนกลับได้โดยไม่กู้ข้อมูล

### 6.2 Jenkins: build และ publish

1. เจ้าของระบบ merge เข้า `main`
2. Jenkins เริ่มเอง (ทันทีถ้ามี webhook ไม่เช่นนั้นภายใน 5 นาที) **ทุก commit บน `main` เริ่ม run** รวม commit ที่แก้เฉพาะเอกสาร
   (ต่างจาก `deploy.yml` ที่รันเมื่อแก้ `backend/`, `frontend/`, `deploy/` หรือ workflow เท่านั้น)
3. ดูผลที่ **Jenkins → senic-pos** ถ้า fail เปิด run นั้นดูว่าขั้นไหนแดง แล้วอ่าน log ของขั้นนั้น (ข้อ 9)

### 6.3 ผู้อนุมัติ: กด Deploy

run หยุดที่ *Approve* พร้อมคำถาม:

```text
Deploy sha-<12> of Senic POS to production? Check first that the backup container is healthy and the disk has room (deploy/README.md).
```

1. **ก่อนกด ตรวจบน host ของ production**:

   ```bash
   docker ps -a --filter name=senicpos- --format 'table {{.Names}}\t{{.Status}}'   # container backup ต้อง healthy
   df -h                                                                          # disk มีที่ว่าง
   ```

   stack จะ dump ฐานข้อมูลก่อน API รุ่นใหม่ start (`backup-before-deploy`) ถ้า dump ล้มเหลว API รุ่นใหม่จะไม่ start
   และไม่มี migration แต่ API เดิมถูกแทนที่ไปแล้ว **ระบบหยุดจนกว่าจะแก้แล้ว deploy ใหม่หรือย้อนกลับ** หน้าขายทำงานต่อแบบออฟไลน์ระหว่างนั้น
   เผื่อ disk ประมาณ 20 เท่าของขนาด dump หนึ่งไฟล์ (*สำรองและกู้คืนฐานข้อมูล* ใน [deploy/README.md](../deploy/README.md))
2. ดูว่า release นี้มี migration หรือไม่ ถ้ามี ต้องเป็นแบบที่รุ่นก่อนหน้ายังทำงานได้ (6.1 ขั้นที่ 4)
3. กด **Deploy** หรือ **Abort** เพื่อไม่ขึ้น กดได้เฉพาะคนใน `SENIC_DEPLOY_APPROVERS` (ผู้ดูแล Jenkins กดได้เสมอ)
   log บันทึกว่าใครกด: `sha-<12> was approved for production by <user>.`
4. Jenkins สั่ง Portainer แล้วรอจน `/health` รายงาน `sha-<12>` (ไม่ตั้ง `SENIC_HEALTH_TIMEOUT_SECONDS`: 900 วินาที)
   คำอธิบายของ run เป็น `sha-<12> deployed`

สิ่งที่ต้องรู้:

* **ไม่มีคนตอบภายใน 4 ชั่วโมง** หรือกด **Abort**: run จบแบบ aborted, image ยังอยู่ใน Harbor, ไม่มีอะไรถูก deploy
* **run ที่รอคำตอบกัน run ถัดไปของ `main` ไว้ทั้งหมด** (รวม check) ต้องตอบหรือ abort
* **มี commit ใหม่เข้ามาระหว่างรอ**: การกด Deploy ของ run เก่าจะถูกปฏิเสธ (`This checkout is sha-..., but the release that was built and approved is sha-<12>. Nothing was deployed.`)
  run ถัดไปจะถามใหม่สำหรับ commit ล่าสุด
* **อย่าหยุด run ระหว่างขั้น Deploy** Portainer ทำต่อจนจบ การหยุดทำให้ไม่รู้ผล
* Portainer ดึง `deploy/docker-compose.yml` จาก `main` ใหม่ทุกครั้งที่ deploy การแก้ไฟล์ compose จึงขึ้นพร้อม release
  และ deploy ลบ service ที่ไม่มีในไฟล์แล้ว (`prune`)

### 6.4 หลัง deploy: ตรวจ production

```bash
curl -s https://<pos>/health          # version ต้องเป็น sha-<12> ใหม่
curl -s https://<pos>/health/ready    # 200 และ "database":"reachable" (503 เมื่อ API ต่อฐานข้อมูลไม่ได้)
docker ps -a --filter name=senicpos- --format 'table {{.Names}}\t{{.Status}}'
docker exec <container backup> ls -lh /backups   # มี predeploy-<เวลา UTC>-sha-<12>.dump ใหม่
```

`backup-before-deploy` ต้องเป็น `Exited (0)` ส่วน `postgres`, `api` และ `backup` ต้อง `Up (healthy)`

Jenkins ไม่รัน smoke test หลัง deploy (step *Smoke test of production* ของ `deploy.yml` รันเฉพาะเมื่อ GitHub เป็นคน deploy)
ให้รันเองในโหมดอ่านอย่างเดียว ซึ่งไม่แก้ข้อมูลและใช้กับ production ได้:

```bash
SMOKE_URL=https://<pos> node deploy/smoke-test.mjs
# ตรวจการ login และการอ่านด้วย: เพิ่ม SMOKE_TENANT_ID, SMOKE_EMAIL, SMOKE_PASSWORD ของบัญชี Owner หรือ Admin ที่สร้างไว้สำหรับงานนี้
```

**ห้ามใช้ `SMOKE_MODE=full` กับ production** โหมดนั้นสร้างสินค้า ลูกค้าและบิล

บันทึก release: วันที่, `sha-<12>`, บรรทัด `Before:`, คนที่อนุมัติ

### 6.5 ตัวเลือกตอนรันเอง

**Build with Parameters** (มีหลัง run แรก):

| ตัวเลือก | ค่าเริ่มต้น | ผล |
| --- | --- | --- |
| `DEPLOY` | เปิด | ปิด: `main` publish อย่างเดียว ไม่ถามและไม่ deploy คำอธิบายเป็น `sha-<12> published, not deployed` |
| `SCAN_IMAGES` | ปิด | เปิด: สแกนทั้ง 2 image ด้วย Trivy ก่อน publish พบช่องโหว่ HIGH หรือ CRITICAL ที่มีตัวแก้ = run fail และไม่มีอะไรถูก publish |

`SCAN_IMAGES` ต้องมี Trivy ใน image ของ Jenkins (`INSTALL_TRIVY=true`) คู่มือของ platform (ข้อ 8) บันทึกว่าเคยสแกน image ของ POS
บน Jenkins ทดลองแล้วพบช่องโหว่ระดับ HIGH ที่มีตัวแก้ทั้งใน `api` และ `web` จึงคาดว่าการเปิดครั้งแรกจะ fail จนกว่าจะอัปเดต base image และ package

run ที่กดเองก็ build commit ล่าสุดของ `main` เสมอ Jenkins ใช้ build release เก่าเพื่อย้อนกลับไม่ได้ (ข้อ 7)

### 6.6 สิ่งที่ Jenkins ปฏิเสธ

| เมื่อไร | ข้อความ (ย่อ) |
| --- | --- |
| `main` ไม่มี `SENIC_IMAGE_REGISTRY` | `SENIC_IMAGE_REGISTRY is not set in Jenkins, so there is nowhere to publish` |
| `SENIC_IMAGE_REGISTRY` ผิดรูปแบบ (มี `https://`, ตัวพิมพ์ใหญ่, ไม่มีชื่อ project) | `It must be the registry's host and the project's name in lower case` |
| `SENIC_IMAGE_REGISTRY` เป็นที่อยู่ของหน้าใน Harbor (`.../harbor/projects/...`) | `which is the address of a page in Harbor` |
| ตั้ง `SENIC_POS_HEALTH_URL` แต่ไม่มี `SENIC_PORTAINER_URL` | `The deploy is only partly set up` |
| เปิด deploy แต่ไม่มี `SENIC_DEPLOY_APPROVERS` | `SENIC_DEPLOY_APPROVERS is not set in Jenkins` |
| checkout ที่เก็บไว้ไม่ใช่ commit ของ run หรือมีการแก้ไฟล์ | `The checkout that was kept is ...` / `has changes of its own` |
| tag มีใน Harbor แล้ว | ไม่ push ซ้ำ (`is already published and stays as it is.`) ไม่ใช่ error |
| ถาม Harbor ไม่ได้ว่ามี tag หรือยัง | `Could not ask the registry about ..., so nothing more was pushed` |
| ขั้น Deploy: checkout ไม่ใช่ commit ที่อนุมัติ หรือตัวแปรถูกลบระหว่างรอ | `... Nothing was deployed.` |
| stack ไม่มี / ไม่ได้สร้างจาก Git / มีชื่อซ้ำ / id ไม่ใช่ตัวเลข | `does not exist` / `was not created from a Git repository` / `More than one stack is named` / `PORTAINER_STACK_ID must be a number.` |
| Portainer ตอบโดยไม่มีตัวแปรของ stack | `Portainer answered without the variables of stack ...` |

`deploy/portainer.mjs` ไม่ตามการ redirect (กุญแจจะติดไปด้วย) และไม่พิมพ์ค่า secret ของ stack ในข้อความ error
POS ไม่มีสวิตช์ hold แบบ platform: ถ้าไม่ต้องการให้ deploy ให้ปิด `DEPLOY`, กด **Abort** หรือเอา `SENIC_POS_HEALTH_URL` ออก

## 7. ย้อนกลับ

Jenkins และ Portainer ไม่ย้อนกลับเอง ไม่ว่า deploy จะล้มเหลวหรือ `/health` ไม่รายงานรุ่นใหม่ ทำใน Portainer:

1. **หา tag ก่อนหน้า**: บรรทัด `Before:` ใน log ของ *Deploy* ของ run ล่าสุด (ข้อ 5 ขั้นที่ 9) หรือคำอธิบายของ run ก่อนหน้าใน Jenkins
   หรือชื่อไฟล์ `predeploy-*` ของการ deploy ครั้งก่อน (ชื่อไฟล์มี tag ที่ deploy ครั้งนั้น)
2. **Stacks → senicpos**: ตั้ง `IMAGE_TAG` เป็น tag นั้น ถ้า release นั้นอยู่ใน registry อื่น ตั้ง `IMAGE_REGISTRY` กลับด้วย
   (release ก่อนย้ายมา Harbor อยู่บน GHCR: `ghcr.io/picthaisky` หรือลบตัวแปรนี้ = ค่าเริ่มต้นเดียวกัน)
3. **Pull and redeploy** พร้อม **Re-pull image**
4. ตรวจตามข้อ 6.4: `/health` ต้องรายงาน tag เก่า แล้วรัน smoke test โหมดอ่านอย่างเดียว
5. **Revert commit ที่มีปัญหาใน `main`** ไม่เช่นนั้น run ถัดไปจะ build commit นั้นอีกและถามให้ deploy

**การย้อนกลับไม่ได้นำฐานข้อมูลกลับมา** รุ่นเก่าจะรันบนฐานที่ migrate ไปแล้ว ซึ่งใช้ได้ตราบที่ migration ทำตาม *กติกาของ migration*
ถ้ารุ่นใหม่ทำข้อมูลเสีย ให้กู้จากไฟล์ `predeploy-*` ของการ deploy ครั้งนั้นตาม *กู้คืน* ใน [deploy/README.md](../deploy/README.md)
โดยยอมเสียข้อมูลที่เกิดหลังจากนั้น (บิลที่ขายระหว่างนั้นต้องบันทึกใหม่) อ่าน *Rollback* ในไฟล์เดียวกันก่อน
รวมถึงกรณีย้อนไปรุ่นก่อนมีรหัสร้าน

## 8. ข้อควรระวัง

* **Jenkins อยู่บน host เดียวกับ production** (SD-1 ใน `senic-tenants-platform/docs/decisions.md`): Jenkins ถือ Docker ของ host
  ที่รัน production ของทุก product ทุกบัญชีของ Jenkins, credential ทั้งสามตัว และทุกคนที่ merge เข้า `main` ได้มีสิทธิ์เท่ากับ root บน host นั้น
  จนกว่างานของ Jenkins จะย้ายไปเครื่องอื่น:
  * job build เฉพาะ `main` ไม่ใช้ Multibranch, ไม่ build pull request, ไม่ build fork (repository นี้เป็น public)
  * แต่ละคนใช้บัญชี Jenkins ของตัวเอง ไม่ใช้บัญชีร่วม log จะบอกว่าใครอนุมัติ
  * จากภายนอกเข้าถึง Jenkins ได้อย่างมากแค่ที่ `/github-webhook/`
  * เจ้าของระบบต้องยืนยันเงื่อนไขนี้ก่อน Jenkins deploy product ใดเป็นครั้งแรก (รายการ *Waiting for a person* ในไฟล์เดียวกัน)
* **deploy ทางเดียว**: เมื่อเปิด deploy ของ Jenkins แล้ว GitHub ต้องไม่มี `PORTAINER_API_KEY` หรือ `PORTAINER_WEBHOOK_URL`
  (ทั้ง repository secrets และ environment `production`) และ stack ต้องไม่มี GitOps webhook หรือ polling
* **Portainer ต้องเรียกด้วยที่อยู่ภายในเครือข่าย** (`SENIC_PORTAINER_URL`): redeploy ใช้เวลาหลายนาที proxy ที่ตัด request ก่อนหน้านั้นทำให้ไม่รู้ผล
  ถ้า Portainer ไม่ตอบ (Node เลิกรอคำตอบหลัง 5 นาที) หรือ gateway หน้า Portainer ตอบ `502`/`504` หลังส่งคำสั่งแล้ว
  Jenkins เตือน `The outcome is unknown` แล้วให้ขั้นรอ `/health` ตัดสิน
* **build และ test ใช้ทรัพยากรของ host ที่รับลูกค้าอยู่** ตั้ง executor ของ Jenkins เป็น 1 ตัว (คู่มือ platform ข้อ 7) และดู run แรก ๆ
* **image เก่าไม่ถูกลบเอง** ทั้งบน host (`docker system df`) และใน Harbor ลบของเก่าเป็นระยะ disk เต็มหยุด PostgreSQL ของทุก product
  ใน Harbor ห้ามตั้ง retention ที่ลบ tag `sha-*` ที่อาจต้องใช้ย้อนกลับ
* **registry ต้องเป็นที่อยู่เดียวกันทุกที่**: `SENIC_IMAGE_REGISTRY` ใน Jenkins, registry ใน Portainer และ `IMAGE_REGISTRY` ที่ Jenkins ตั้งใน stack
* **คง GHCR ไว้** (RD-3): `deploy.yml` ยัง push ขึ้น GHCR เมื่อ merge และ Portainer ต้องยังดึงจาก GHCR ได้ เพื่อย้อนกลับไป release ก่อนย้าย
* **`ENFORCE_ENTITLEMENTS` และตัวแปรอื่นของ stack** Jenkins ไม่แตะ แก้ใน Portainer เท่านั้น

## 9. แก้ปัญหา

| อาการ | สาเหตุ | วิธีแก้ |
| --- | --- | --- |
| หน้า Configure ขึ้น *Failed to connect to repository* | token ของ `github-pat` อ่าน repository นี้ไม่ได้ | ข้อ 3.1 |
| Jenkins ไม่รันหลัง merge เข้า `main` | ยังไม่ถึงรอบถาม (5 นาที), ยังไม่เคยมี run แรก (trigger ยังไม่ถูกตั้ง) หรือ run ก่อนหน้ารอ Approve อยู่ | รอ, กด **Build Now**, หรือตอบ/abort run ที่รอ |
| *Prepare*: `SENIC_IMAGE_REGISTRY is not set` หรือ `must be the registry's host and the project's name in lower case` | ตัวแปรขาด, มี `https://`, ตัวพิมพ์ใหญ่ หรือเป็น URL ของหน้าใน Harbor | ข้อ 3.2 |
| *Prepare*: `The deploy is only partly set up` | ตั้ง `SENIC_POS_HEALTH_URL` แต่ไม่มี `SENIC_PORTAINER_URL` | ตั้งทั้งคู่ หรือเอา `SENIC_POS_HEALTH_URL` ออก |
| *Prepare*: `SENIC_DEPLOY_APPROVERS is not set in Jenkins` | เปิด deploy แล้วแต่ยังไม่ระบุคนอนุมัติ | ตั้ง `SENIC_DEPLOY_APPROVERS` (ข้อ 3.2) |
| *Prepare*: `checks only, nothing is published` บน `main` | Jenkins ไม่เห็น branch เป็น `main` | Branch Specifier `*/main` (ข้อ 3.3) |
| ขั้นใดก็ได้ มีข้อความขึ้นต้น `in-container.sh:` | หา container ของ Jenkins ไม่เจอ หรือ workspace ไม่ได้อยู่บน volume ของมัน | ตั้งตัวแปรที่ข้อความระบุ (เช่น `CI_CONTAINER`) |
| ขั้นใดก็ได้ Docker แจ้งเรื่อง `volume-subpath` | Docker บน host เก่ากว่า 26 | อัปเกรด Docker |
| *Deployment files* fail | test ของไฟล์ deploy ไม่ผ่าน หรือ compose อ่านไม่ได้ | รัน `node --test deploy/*.test.mjs` ในเครื่องแล้วแก้ใน pull request |
| *Backend*: `PostgreSQL for the tests did not start.` | host เริ่ม container ไม่ได้ใน 2 นาที | อ่าน log บรรทัดก่อนหน้า ตรวจ disk |
| *Backend* หรือ *Frontend* fail | test, lint, format หรือขนาด bundle ไม่ผ่าน | แก้ใน pull request คำสั่งเดียวกับ `ci.yml` |
| *Scan*: `Trivy is not installed in this Jenkins` | image ของ Jenkins ไม่มี Trivy | build image ของ Jenkins ด้วย `INSTALL_TRIVY=true` หรือปิด `SCAN_IMAGES` |
| *Scan*: `Trivy found HIGH or CRITICAL vulnerabilities that have a fix in: ...` | base image หรือ package มีช่องโหว่ที่มีตัวแก้ | อัปเดตแล้ว merge ใหม่ หรือรันโดยปิด `SCAN_IMAGES` ตามที่ตกลงกัน |
| *Publish*: `unauthorized` หรือ `denied` | robot push ไม่ได้ หรือไม่มี project นั้น | credential `harbor-robot-push` (ชื่อเต็ม `robot$...`) และ `SENIC_IMAGE_REGISTRY` |
| *Publish*: `413` | proxy หน้า Harbor ปฏิเสธ layer ใหญ่ | ใช้ที่อยู่ภายในเครือข่ายของ Harbor (คู่มือ platform ข้อ 7) |
| *Publish*: `is already published and stays as it is.` | tag นี้มีแล้ว (รันซ้ำ commit เดิม) | ไม่ใช่ error |
| *Publish*: `Could not ask the registry` | Harbor ไม่ตอบ ยังไม่มีอะไรถูก push เพิ่ม | รันใหม่ |
| run ไม่หยุดที่ *Approve* และจบด้วย `published, not deployed` | deploy ยังไม่เปิด (ไม่มี `SENIC_POS_HEALTH_URL`) หรือปิด `DEPLOY` | ข้อ 5 หรือรันใหม่โดยเปิด `DEPLOY` |
| กด Deploy ไม่ได้ | user ไม่อยู่ใน `SENIC_DEPLOY_APPROVERS` | เพิ่ม user หรือ group นั้น |
| *Deploy*: `Nothing was deployed` | มี commit ใหม่ระหว่างรอ หรือ `SENIC_PORTAINER_URL`/`SENIC_POS_HEALTH_URL` ถูกลบระหว่างรอ | run ถัดไปจะถามใหม่สำหรับ commit ล่าสุด |
| *Deploy*: `Cannot reach Portainer at ...` | `SENIC_PORTAINER_URL` ผิดหรือเรียกไม่ถึงจาก host | ใช้ที่อยู่ภายในเครือข่ายที่ host เรียกถึง ยังไม่มีอะไรถูก deploy |
| *Deploy*: `failed with 401` หรือ `403` `(check PORTAINER_API_KEY ...)` | token ผิดหรือหมดอายุ หรือ user ไม่มีสิทธิ์ใน environment | ตรวจ `portainer-api-key-prod` และสิทธิ์ของ user (ข้อ 3.5) |
| *Deploy*: `Portainer answered without the variables of stack` | user ของ token เห็น stack แต่ไม่เห็นตัวแปร | ให้ user นั้นจัดการ stack ได้ (ข้อ 3.5 ขั้นที่ 1) |
| *Deploy*: `Stack "senicpos" does not exist` หรือ `More than one stack is named` | ชื่อ stack ไม่ตรง หรือมีชื่อซ้ำ | `SENIC_POS_STACK_NAME` หรือ `SENIC_POS_STACK_ID` |
| *Deploy*: `was not created from a Git repository` | stack สร้างแบบ Web editor | สร้าง stack ใหม่จาก Git (*ขั้นที่ 3* ใน [deploy/README.md](../deploy/README.md)) |
| *Deploy*: `failed with 409` | มีการ deploy ของ stack นี้กำลังทำอยู่ | รอให้จบแล้วดูผลใน Portainer |
| *Deploy*: ข้อความของ Portainer อื่น ๆ | Portainer ปฏิเสธหรือทำไม่สำเร็จ ถ้าเป็น `401 Unauthorized` ตอน pull: registry ของ Harbor ใน Portainer ใช้ชื่อ robot ไม่เต็ม, robot ไม่มีสิทธิ์ Pull หรือ environment ยังไม่ได้สิทธิ์ใช้ registry | ข้อ 3.5 ลอง `docker login` และ `docker pull` บน host ด้วยบัญชีเดียวกัน |
| *Deploy*: `Warning: ... The outcome is unknown` | ส่งคำสั่งแล้วแต่ Portainer ไม่ตอบทันเวลา | ขั้นรอ `/health` ตัดสิน ถ้า fail ดู stack ใน Portainer ก่อน deploy ซ้ำหรือย้อนกลับ |
| *Deploy*: `did not become healthy on version sha-<12> within 900s (...)` | dump, migration หรือ API รุ่นใหม่ fail, pull ไม่สำเร็จ หรือช้ากว่ากำหนด | ไม่มีอะไรย้อนกลับเอง ดู log ของ container `backup-before-deploy` และ `api` แล้วแก้หรือย้อนกลับ (ข้อ 7) ถ้าแค่ช้า เพิ่ม `SENIC_HEALTH_TIMEOUT_SECONDS` |
| `/health` ยังเป็นรุ่นเก่าหลัง deploy | Portainer ไม่ได้ดึง image ใหม่ หรือ `IMAGE_TAG` ไม่ถูกบันทึก | ตรวจตัวแปรของ stack แล้ว redeploy โดยเปิด Re-pull image |
| Portainer: `network senic-internal declared as external, but could not be found` | ยังไม่ได้สร้าง network ร่วมบน host | *สิ่งที่ต้องมีก่อน* ใน [deploy/README.md](../deploy/README.md) |
| run ล่าสุดยังไม่เริ่ม (pending) | run ก่อนหน้ารอ Approve อยู่ | ตอบหรือ abort run นั้น |

## 10. Jenkins ชุดเดียวกันกับ product อื่น

Jenkins, Harbor และ Portainer ชุดเดียวใช้กับทั้ง 4 product แต่ละ product มี job และ `Jenkinsfile` ของตัวเอง

| Product | Job (แนะนำ) | Repository | ตัวแปรที่เปิดให้ Jenkins deploy | ถ้าไม่ตั้ง |
| --- | --- | --- | --- | --- |
| Senic Tenants Platform | `senic-tenants-platform` | `picthaisky/senic-tenants-platform` | `SENIC_PLATFORM_URL` + ต้องมี `SENIC_DEPLOY_APPROVERS` | publish อย่างเดียว |
| Senic POS | `senic-pos` | `picthaisky/senic-pos-saas-system` | `SENIC_POS_HEALTH_URL` | publish อย่างเดียว |
| Senic Billing | `senic-billing-next` | `picthaisky/senic-billing-next` | `SENIC_BILLING_HEALTH_URL` | publish อย่างเดียว |
| Senic Accounting | `senic-accounting` | `senic-inc/Cloud-Accounting-SaaS` | ไม่มี: Jenkins ไม่ deploy | publish อย่างเดียวเสมอ |

ตัวแปรที่ใช้ร่วม (**Manage Jenkins → System → Global properties → Environment variables**):

| ตัวแปร | ใช้โดย | หมายเหตุ |
| --- | --- | --- |
| `SENIC_IMAGE_REGISTRY` | ทุก product | จำเป็นสำหรับ `main` |
| `SENIC_IMAGE_REGISTRY_INSECURE` | ทุก product | `true` เฉพาะ registry แบบ HTTP ธรรมดา |
| `SENIC_PORTAINER_URL` | platform, POS, Billing | ที่อยู่ Portainer **ภายในเครือข่าย** ตั้งตัวนี้ตัวเดียวไม่ได้เปิด deploy ของ product ใด |
| `SENIC_DEPLOY_APPROVERS` | platform, POS, Billing | user หรือ group ของ Jenkins ที่กด Deploy ได้ คั่นด้วย `,` **ตั้งตัวแปรเปิด deploy ของ product ใดแล้วต้องมีตัวนี้ ไม่เช่นนั้น run ของ product นั้น fail ที่ *Prepare*** (run ของ product อื่นที่ยังไม่เปิด deploy ไม่ได้รับผล) |
| `SENIC_HEALTH_TIMEOUT_SECONDS` | platform, POS, Billing | ไม่ตั้ง: 900 |

credential ที่ใช้ร่วม: `github-pat` (หรือ token แยกต่อเจ้าของ repository), `harbor-robot-push` และ `portainer-api-key-prod`
(Accounting ไม่ใช้ตัวสุดท้าย) ก่อนเปิด deploy ของ product ใด อ่าน *Release ด้วย Jenkins* ใน `deploy/README.md` ของ product นั้น

การตัดสินใจใน `senic-tenants-platform/docs/decisions.md` ที่เกี่ยวกับ POS:

| รหัส | เกี่ยวกับ POS อย่างไร |
| --- | --- |
| SD-1 | Jenkins บน host ของ production ได้ภายใต้เงื่อนไข: job ทุกตัว build เฉพาะ `main`, ทุก deploy อนุมัติด้วยบัญชี Jenkins ของคนที่มีชื่อใน `SENIC_DEPLOY_APPROVERS` และ `deploy/portainer.mjs` ของ POS ปฏิเสธ stack ที่ตอบโดยไม่มีตัวแปรและไม่ตาม redirect เจ้าของระบบยืนยันเงื่อนไขก่อน deploy ครั้งแรก |
| RD-1 | ของที่ merge วันที่ 2026-12-17: POS ไม่มีอะไรต้องปล่อย |
| RD-2 | เกี่ยวกับ migration ของ Billing เท่านั้น ไม่เกี่ยวกับ POS |
| RD-3 | ไฟล์ของ pipeline ของ POS merge ได้ เปิด deploy ของ Jenkins ทีละ product: platform ก่อน แล้ว POS แต่ละตัวหลังอ่านรุ่นของ Portainer, จดเวอร์ชันที่รันอยู่และ registry ของมันเป็นทางกลับ (ห้ามใช้ `latest`) และระบุคนอนุมัติ GHCR ยัง publish ต่อเป็นสำเนานอก host |

## ไฟล์ที่เกี่ยวข้อง

| ไฟล์ | หน้าที่ |
| --- | --- |
| [Jenkinsfile](../Jenkinsfile) | ขั้นทั้งหมดของ pipeline |
| [deploy/jenkins/in-container.sh](../deploy/jenkins/in-container.sh) | รันคำสั่งใน container ที่เห็นเฉพาะ checkout ของ run |
| [deploy/jenkins/Dockerfile](../deploy/jenkins/Dockerfile) | image ของเครื่องมือ (`tools`, `dotnet`) |
| [deploy/portainer.mjs](../deploy/portainer.mjs) | สั่ง Portainer (`create`, `preflight`, `deploy`, `wait-healthy`) |
| [deploy/jenkins.test.mjs](../deploy/jenkins.test.mjs) | ตรวจว่า `Jenkinsfile` รันคำสั่งชุดเดียวกับ `ci.yml` และ `in-container.sh` ส่งอะไรให้ Docker |
| [deploy/portainer.test.mjs](../deploy/portainer.test.mjs) | test ของ `portainer.mjs` |
| [deploy/docker-compose.yml](../deploy/docker-compose.yml) | stack ที่ Portainer อ่านจาก Git |
| [deploy/stack.env.example](../deploy/stack.env.example) | ตัวแปรของ stack ทุกตัว |
| [deploy/smoke-test.mjs](../deploy/smoke-test.mjs) | ตรวจ stack ที่รันอยู่ (โหมดอ่านอย่างเดียวใช้กับ production ได้) |
| [deploy/README.md](../deploy/README.md) | คู่มือ stack, deploy, rollback, สำรองและกู้คืน |
| [.github/workflows/ci.yml](../.github/workflows/ci.yml) | check ของทุก pull request (รวม 2 ตัวที่ Jenkins ไม่รัน) |
| [.github/workflows/deploy.yml](../.github/workflows/deploy.yml) | build ขึ้น GHCR และทาง deploy ของ GitHub (ปิดเมื่อ Jenkins deploy) |
| [.github/workflows/portainer-stack.yml](../.github/workflows/portainer-stack.yml) | สร้าง stack ครั้งแรก (กดรันเอง) |
| [HealthController.cs](../backend/SenicPosSaaS.API/Controllers/HealthController.cs) | `/health` และ `/health/ready` ที่รายงาน `version` |

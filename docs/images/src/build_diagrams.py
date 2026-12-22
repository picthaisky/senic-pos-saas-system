"""Builds the pictures in this repository's README (3D isometric diagrams).

    python docs/images/src/build_diagrams.py          # SVG only
    python docs/images/src/build_diagrams.py --png    # also PNG at 2x, for slides (needs Edge or Chrome)

Edit the facts here when the system changes; isodiagram.py is the shared renderer
(the same file in all four Senic repositories).
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from isodiagram import *  # noqa: E402,F401,F403

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
PNG = "--png" in sys.argv


def save(d, name):
    path = d.save(os.path.join(OUT, name + ".svg"))
    if PNG:
        export_png(path, scale=2)
    print("wrote", os.path.relpath(path))


# ---------------------------------------------------------------- pos
POS="#F59E0B"; PLAT="#818CF8"; DB="#14B8A6"; EXT="#EC4899"; NET="#38BDF8"; GR="#64748B"
d=Diagram("Senic POS — สถาปัตยกรรมระบบ","PWA ขายหน้าร้าน (ออฟไลน์ได้) · .NET 10 API · PostgreSQL 16 · รับแพ็กเกจจาก senic-tenants-platform",tag="SENIC POS · ARCHITECTURE")
d.zone(0,1,6,10,"CLIENT DEVICES",color=NET)
d.zone(8,1,14,10,"POS STACK · DOCKER / PORTAINER",color=POS)
d.zone(14,-8,8,6.5,"SENIC PLATFORM",color=PLAT,label_side="e")
d.zone(8,13,14,4,"EXTERNAL",color=EXT)
till=d.block(1.6,2,2.6,2.2,0.9,color=NET,icon="cart",title="จุดขาย · Cashier PWA",sub=["ขายออฟไลน์ได้ · IndexedDB queue"])
own=d.block(1.6,7,2.6,2.2,0.9,color=NET,icon="chart",title="เจ้าของร้าน / ผู้จัดการ",sub=["Dashboard · รายงาน · สต็อก"],label="left")
web=d.block(9.4,4,2.4,2.4,1.2,color=POS,icon="browser",title="web · nginx 1.27",sub=["SPA + PWA · พอร์ต 8080"],label="left",dy=-40)
api=d.block(13.6,3.6,2.8,2.8,2.0,color=POS,style="server",icon="api",title="api · .NET 10",sub=["REST :8080 · Integration :8081","SignalR · Web Push · QuestPDF"],dx=-60)
db=d.cylinder(19.3,5,1.1,1.6,color=DB,title="PostgreSQL 16",sub=["SenicPosDb"],dx=30)
bk=d.block(18.3,8.3,2,1.6,0.7,color=GR,icon="clock",title="backup",sub=["pg_dump ทุกวัน + ก่อน deploy"],label="right")
pl=d.block(16.2,-6.6,3,3,1.5,color=PLAT,style="server",icon="gear",title="senic-tenants-platform",sub=["แพ็กเกจ · limits · features"],label="right")
s3=d.block(18.5,14,2,1.8,0.8,color=EXT,icon="cloud",title="S3 offsite",sub=["rclone 1.76"],label="below")
wp=d.block(13.8,14,2,1.8,0.8,color=EXT,icon="bell",title="Web Push",sub=["VAPID"],label="below")
d.link(till.port("e"),web.port("w",0.25),color=NET,label="HTTPS /api · /hubs")
d.link(own.port("e"),web.port("w",0.8),color=NET)
d.link(web.port("e"),api.port("w"),color=POS,label="proxy")
d.link(api.port("e"),db.port("w"),color=DB,label="EF Core 10")
d.link(pl.port("s"),api.port("n",0.7),route="yx",color=PLAT,label="PUT entitlement · :8081")
d.link(db.port("s"),bk.port("n"),color=GR,dashed=True)
d.link(bk.port("s"),s3.port("n"),color=EXT,dashed=True)
d.link(api.port("s",0.5),wp.port("n"),color=EXT,dashed=True,label="push")
d.add_legend(NET,"อุปกรณ์ผู้ใช้"); d.add_legend(POS,"POS stack"); d.add_legend(DB,"ฐานข้อมูล"); d.add_legend(PLAT,"Senic Platform"); d.add_legend(EXT,"บริการภายนอก")
save(d, "pos-architecture")

# ---------------------------------------------------------------- posflow
POS="#F59E0B"; DB="#14B8A6"; NET="#38BDF8"; OFF="#F472B6"; OK="#22C55E"; RT="#A78BFA"
d=Diagram("Senic POS — ขั้นตอนการขาย (ออนไลน์ / ออฟไลน์)","ทุกบิลมี clientOrderId จึงส่งซ้ำได้โดยไม่เกิดบิลซ้ำ · ราคาคิดจากฐานข้อมูลเสมอ ไม่เชื่อราคาจากเครื่อง",tag="SENIC POS · SALE WORKFLOW")
d.zone(0,0,7,7,"TILL · PWA",color=NET)
d.zone(9,0,15,7,"API · ONE TRANSACTION",color=POS)
d.zone(0,9,7,6,"OFFLINE",color=OFF)
d.zone(26,0,6,7,"REALTIME",color=RT,label_side="e")
cart=d.block(1.5,2,2.6,2.6,1.0,color=NET,icon="cart",title="สแกน / ค้นหา → ตะกร้า",sub=["ส่วนลดรายการ · ส่วนลดท้ายบิล","ลูกค้า · แลกแต้ม"],step=1)
post=d.block(10.2,2,2.4,2.4,1.4,color=POS,icon="api",title="POST /api/orders",sub=["clientOrderId กันบิลซ้ำ"],step=2)
price=d.block(14.2,2,2.4,2.4,1.4,color=POS,icon="box",title="ราคาจาก DB · ตัดสต็อก",sub=["xmin row version · retry"],step=3,label="below")
vat=d.block(18.2,2,2.4,2.4,1.4,color=POS,icon="scale",title="ส่วนลด → VAT 7%",sub=["None / Inclusive / Exclusive","ปัดครั้งเดียวต่อบิล"],step=4)
pts=d.cylinder(22.4,3.2,1.1,1.5,color=DB,title="บันทึกบิล + แต้มสะสม",sub=["Completed ทันที"],label="below")
hub=d.block(27.6,2,2.6,2.6,1.2,color=RT,icon="bell",title="SignalR",sub=["OrderCreated · LowStock"],step=5)
q=d.block(1.5,10.5,2.6,2.6,1.0,color=OFF,icon="wifi-off",title="เน็ตหลุด → คิวใน IndexedDB",sub=["ตัดสต็อกในเครื่อง","สำรองเป็น CSV / JSON ได้"],label="below")
d.link(cart.port("e"),post.port("w"),color=NET,label="ออนไลน์")
d.link(post.port("e"),price.port("w"),color=POS)
d.link(price.port("e"),vat.port("w"),color=POS)
d.link(vat.port("e"),pts.port("w"),color=DB)
d.link((23.5,3.2),hub.port("w"),color=RT)
d.link(cart.port("s"),q.port("n"),color=OFF,label="network error")
d.link(q.port("e"),post.port("s"),via=[(11.4,11.8)],color=OFF,dashed=True,label="sync เมื่อกลับมาออนไลน์ · เก่าสุดก่อน")
d.add_legend(NET,"เครื่องขาย"); d.add_legend(POS,"API transaction"); d.add_legend(DB,"PostgreSQL"); d.add_legend(OFF,"เส้นทางออฟไลน์"); d.add_legend(RT,"แจ้งเตือนสด")
save(d, "pos-sale-workflow")

# ---------------------------------------------------------------- release
d=release_pipeline("Senic POS","#F59E0B",["senic-pos-saas-system-api","senic-pos-saas-system-web"],
  ["deploy files · dotnet test (PostgreSQL ชั่วคราว)","frontend: lint · format · test · build","2 images · Trivy (เลือกได้)"],
  alt="ทางเลือก: GitHub Actions deploy.yml → GHCR → Portainer (ใช้ได้ทีละทางเท่านั้น)", tag="SENIC POS · RELEASE")
save(d, "pos-release-pipeline")

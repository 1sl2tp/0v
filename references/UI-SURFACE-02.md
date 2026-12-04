# UI-SURFACE-02 — nghiên cứu trước phát hành v13.319

Status: RESEARCH ONLY. Base public source v13.318 `f026bf3c24e0cb5e81704d72bd9d8e20299bcb63`, HTML `c5cf4c22`. PR #363 head `73549d0d` đang là đường phát hành riêng; không sửa PR đó, main, HTML, version, SQL, cron34, sổ thu hoặc Outbox. Chỉ rebase và tích hợp sau khi v13.319 đã được xác minh Pages. Không mở PR, chạy workflow hay phát hành từ nhánh nghiên cứu.

## SDD specify / clarify
Hai ảnh JPEG người dùng cung cấp: Fathom (feed + danh bạ chat), Invoz (dashboard, invoices, bottom sheet). Chỉ học phân lớp, typography, thẻ, mật độ, radius và hierarchy; không tạo mạng xã hội/story, thanh tab đáy, nút cộng lớn, tính năng invoice mới. Không có ảnh nội dung cuộc hội thoại/composer trong hai mẫu, nên các đề xuất đó lấy từ owner 0v, không gán cho Fathom/Invoz. Mọi ngưỡng hiện hành và KB-LOCK v13.27 giữ nguyên. RULES.md là constitution duy nhất. Không nhập dependency, không duplicate owner, không ghi đè CSS bằng lớp vá mới.

## E0 — đo ảnh nguồn
`contract.json` lưu hash SHA256, độ phân giải, tọa độ mẫu RGB trên ảnh gốc; không lưu ảnh hoặc thông tin người trong ảnh vào Git. Màu là median patch từ JPEG (7×7, accent 5×5), có sai số nén. Kích thước là khoảng ước lượng từ thumbnail ngang 700px, chuẩn hóa inner mock phone thành viewport giả định 390; không phải thông số CSS/native của tác giả. Fathom inner width ~250px, hệ số 1.56; Invoz ~182px, hệ số 2.143. Quan sát:
| Bề mặt | Fathom | Invoz |
|---|---|---|
| Canvas | #F4F4F4 | #F3F5F4 |
| Thẻ | #FFFFFF | #FFFFFF |
| Accent/action | #36AAFF | #101211 |
| Chi tiết | badge xanh; trạng thái #09D448 | card #020202, card con #161616 |
| Hình học | search 54–58, row 71–75, gap 8–12, radius 34–38, avatar 46–50 | popup width 365–375, radius 23–29, inset 15–19, field 47–52, primary 49–54, card radius 12–16 |
Không dùng trắng trên xanh mẫu cho chữ nhỏ: #36AAFF / #FFFFFF chỉ 2.51:1. Đề xuất màu semantic #0069B3 có 5.72:1 trên trắng, 5.20:1 trên #F4F4F4; muted hiện hữu #676767 trên #F4F4F4 5.14:1, ink #0D0D0D 17.67:1. Không đổi màu semantic cảnh báo/thu tiền hay dùng màu thay text/status.

## E0 — đối chiếu source 0v (declaration, chưa phải computed style)
| Khu vực | Source ở index.html base | Owner / đề xuất nghiên cứu |
|---|---|---|
| Nền/Surface | :root --paper #fff, --soft #f7f7f8, --sidebar #fcfcfc; L1006–1056 face chat đặc, popup gradient, rail/directory/active gradient | Surface: B tách canvas directory/CRM khỏi card, solid face/active, giảm gradient & inset shadow, không thay edge/focus |
| Top | --header-size 56px; --touch 44px, mobile directory top/filter hiện hữu | Geometry/Surface/Button: giữ 44px hit, safe area, baseline, không đưa title to hoặc story vào |
| Danh bạ | L86,147,164,176,962: row 70px chung, 64px live mobile; avatar 40px chung, mobile var(--touch)=44px; panel inset & row gap 12px, preview 14px, body 16px | Contact/Layout: B paint only; C thử 60–64px row, 4–6px vertical gap, radius 20–24px, avatar 40px; không tăng tổng pitch trên 64px nếu làm giảm density; đo tên/giờ/badge, ellipsis |
| Nội dung | L133,467,1079–1089: bubble radius22, padding10/16, media radius8; mobile max86%, run6/turn12/break16, text16/26; ảnh riêng | Message/Media/Scroll: giữ geometry, A/B, text và ảnh; B chỉ kiểm màu nền tương phản; không sửa planner |
| Composer | L349,465–467: input 44, font floor16/input17, edge1 → min48px ở profile mobile, width82%, gap tin-vùng gõ16px; safe-area hiện hữu | Input/Keyboard/Surface: giữ nguyên toàn bộ hình học/KB4; B chỉ token paint, không transform/blur mặc định, không thêm layer |
| Popup | L1097–1113: radius18, pad12, cap300/320/360/640 theo level, native modal viewport, G2 gradient | Popup/Surface: B nền đặc, single edge, backdrop hiện có; C chỉ xét radius18–22/pad12–16 nếu geometry pass; không ép mọi popup xuống đáy, không đổi focus, dismiss, form actions |
| CRM | Card/Table/Surface, .business-card/.work-card/.bill-pair, min 180px/cột, gap8, ảnh bill contain | B nền nhẹ, white cards, số căn trục, nút đen; C radius12–16/gap8–12/pad12–16; không đổi nghiệp vụ, định dạng tiền/ngày, sổ thu, OCR/ảnh |

## Sources — đọc trực tiếp
- 0v AGENTS, RULES, COMPONENT-API, SURFACE-API-SOURCES; audit-design `d57f9650`, audit-api-browser `248e0018`. Surface, Geometry, Typography, Button, Card, Table, Popup và Keyboard là owner hiện hữu.
- Astryx pinned d63c2497, tokens.stylex.ts `7ca09a98`: semantic body/surface/card/overlay/text tokens, contrast trên tint; Card.tsx `32208a1c`: variant, radius/border/shadow tách riêng; Stack.tsx `c56d7275`: spacing/alignment độc lập. Bản .txt trong repo đã đọc, không chạy/import.
- Adobe React Spectrum pinned 7743784a, usePreventScroll.ts `95421f55`: lifecycle scroll lock đếm và phục hồi, viewport/iOS; chỉ học nguyên tắc giữ native modal, không copy hoặc sửa KB4.
- GitHub Spec Kit docs/reference/agentic-sdd.md: specify → clarify → plan → checklist → tasks → analyze → implement → converge; đã đọc tài liệu, không cài CLI.

## E1 — bộ đo (staging, không phải runtime)
`staging/ui-surface-02/contract.json` là inventory mẫu, source baseline, profiles và gate.
`measure.cjs` export collectSurface({state}) cho page.evaluate của fixture **hiện có**, chỉ đọc visible computed style và geometry, không text/ID khách, không network, không mutate DOM. Trả coverage/missing rõ ràng; contrast chỉ trên màu opaque, unsupported đánh dấu null; không thay audit hiện có. Sau release, dùng trong audit-api-browser.cjs synthetic fixture theo từng route, giữ geometryGuideFixture và audit-design. Mỗi engine×width×state chạy theo lịch CI hiện có, không thêm runner. Width 320/375/390/430, desktop 768/1280; search open/closed, selected/unread/long name, A/B text+media, input focus/multiline, popup levels1–4, bill/CRM data mẫu, keyboard close/return, accessibility modes. Đo paint/radius/padding/gap/line-height, hit region, sibling pitch, contrast và focus. Missing state là PENDING, không xem ẩn là PASS. Đo cùng fixture, cùng số mẫu và profile; baseline A trước candidate B, sau đó mới C nếu A/B đạt. Không đưa script này vào index.html.

## E2 — plan / checklist / tasks
1. Chốt v13.319 trước, xác minh HTTP/manifest/blob/Pages; ghi lại exact public baseline và đo A trên hai engine; không lấy số đo v13.318 làm acceptance cho v13.319.
2. B paint-only tại Surface parent: canvas/card/active/rail/G2 token, giảm gradient/shadow, giữ geometry; không đổi KB4, focus, scroll, popup lifecycle, cache.
3. Chỉ nếu B đạt, C density tại Geometry/Layout/Contact/Card/Popup owner. Không global radius override. So sánh viewport hiển thị được bao nhiêu hàng, không giảm mật độ danh bạ; nếu row+gap vượt baseline, chọn row compact hoặc giữ geometry.
4. Nghiệm thu exact-head: existing audit-design/API/GLASS/FRAME + mọi cổng bảo vệ; WebKit scroll P95<=25ms và <=2/24 frames >25ms, popup P95<=40ms và <=6/24 frames >25ms, cùng 24 mẫu. Anchor <=1px, F5 warm 0 downloads/0 bytes, focus/draft/revoke/rollback không hồi quy. Normal text contrast >=4.5:1, large text và non-text >=3:1; alpha/gradient cần kiểm tra riêng, không suy từ token.
5. Native iPhone Safari/PWA test riêng; không gọi rAF là native paint. Rollback về public accepted v13.319; không sửa SQL/cron34/sổ thu/Outbox. Tất cả runtime/CI/native còn PENDING. Không hạ gate để match mockup. Ghi CHANGE-CHECK và ROADMAP khi thực sự tích hợp sau release.

## Analyze / decisions
Ưu tiên B vì geometry cố định và GLASS đang chặn v13.319 ở các lượt trước; không coi hình ảnh đẹp là bằng chứng GPU nhanh. C có rủi ro giảm số hàng, đổi scroll anchor, keyboard reserve; giữ 82%/48px/16px và input owner khóa. Không sao chép accent xanh nhạt gây contrast thấp hoặc badge online nếu không có dữ liệu presence xác thực. Giữ CRM hành động nghiệp vụ xác nhận hiện có. Không dùng ảnh tham chiếu như tài sản runtime.

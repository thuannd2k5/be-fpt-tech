# Kế hoạch phát triển mobile

Phạm vi gồm backend NestJS và app Expo. Mỗi chức năng được kiểm thử, commit riêng theo từng repo có thay đổi và xác minh SHA trên nhánh `master` sau khi push.

## Tuyển sinh

- [x] **1. Danh sách chờ và giữ chỗ.** Thêm hàng đợi theo lớp, mời theo thứ tự đăng ký và giữ chỗ 24 giờ. Tích hợp vào chi tiết khóa học, danh sách chờ của học viên và màn hình theo dõi của tư vấn viên. Kiểm thử API đã bao phủ tranh chỗ, xác nhận lặp, hết hạn và hủy. Backend ghi danh cần MongoDB replica set hoặc Atlas để đảm bảo giao dịch giữ chỗ và tạo hóa đơn.
- [x] **2. AI tư vấn chọn lớp.** Dùng Gemini ở backend để đọc chủ đề, ngày, giờ và ngân sách. Kiểm tra dữ liệu AI, lọc trên khóa học và lớp thật, hiển thị phí và số chỗ. Có bộ lọc tay khi Gemini hết hạn mức hoặc chưa cấu hình. Nối kết quả với yêu cầu tư vấn và danh sách chờ.

Đặt `GEMINI_API_KEY` trong biến môi trường của backend để dùng AI. `GEMINI_MODEL` là tùy chọn, mặc định `gemini-2.5-flash-lite`. Bài kiểm thử tích hợp dùng phản hồi Gemini mô phỏng.
- [x] **3. Xin chuyển lớp.** Học viên chọn lớp cùng khóa và gửi yêu cầu. Quản lý duyệt sau khi kiểm tra lịch định kỳ, sĩ số, hóa đơn và lớp đang học. Kế toán xác nhận khi học phí thay đổi. Giữ mã hóa đơn, phiếu thu và điểm đã lưu khi chuyển. Nếu phát sinh khoản thu thừa, kế toán xử lý qua luồng hoàn tiền.

## Vận hành lớp

- [x] **4. Đề xuất lịch học bù.** Tìm phương án trong 15 ngày theo phòng, lịch giảng viên, số học viên trùng lịch và các buổi đã đổi lịch. Quản lý chọn phương án trong màn hình điều chỉnh buổi học. Backend kiểm tra lại phòng và lịch giảng viên khi lưu.
- [ ] **5. Cảnh báo học viên cần hỗ trợ.** Tính tín hiệu từ điểm danh và điểm đã công bố. Hiển thị căn cứ cho giảng viên phụ trách. Tùy chọn AI soạn lời nhắc để giảng viên duyệt trước khi gửi. Kiểm tra dữ liệu thiếu và phạm vi lớp.
- [ ] **6. AI hỏi đáp quy chế.** Quản trị viên đăng và cập nhật nội dung quy chế. Học viên đặt câu hỏi và xem phần tài liệu được dùng. Chuyển câu hỏi sang tư vấn viên khi thiếu nguồn. Kiểm tra nguồn đã ngừng áp dụng và trường hợp không tìm thấy câu trả lời.

## Giảng dạy và học tập

- [ ] **7. AI tạo câu hỏi từ bài giảng.** Giảng viên nhập nội dung bài giảng, tạo câu hỏi trắc nghiệm có chủ đề, đáp án và trích đoạn nguồn. Giảng viên chỉnh sửa và công bố. Học viên làm bài, backend chấm điểm và tổng hợp câu sai theo lớp.
- [ ] **8. Hồ sơ năng lực có minh chứng.** Giảng viên ghi nhận kỹ năng và minh chứng cho học viên trong lớp. Học viên xem hồ sơ cá nhân và chủ động bật hoặc thu hồi liên kết chia sẻ. Kiểm tra quyền truy cập và giới hạn dữ liệu chia sẻ.
- [ ] **9. AI lập kế hoạch ôn tập.** Dùng kết quả theo chủ đề và nhận xét đã công bố để đề xuất bài ôn theo tuần. Học viên xem căn cứ và đánh dấu tiến độ. Kiểm tra trường hợp dữ liệu ít và trường hợp Gemini tạm thời không dùng được.

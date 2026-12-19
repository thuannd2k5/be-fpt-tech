# Kế hoạch phát triển mobile

Phạm vi gồm backend NestJS và app Expo. Mỗi chức năng được kiểm thử, commit riêng theo từng repo có thay đổi và xác minh SHA trên nhánh `master` sau khi push.

## Tuyển sinh

- [x] **1. Danh sách chờ và giữ chỗ.** Thêm hàng đợi theo lớp, mời theo thứ tự đăng ký và giữ chỗ 24 giờ. Tích hợp vào chi tiết khóa học, danh sách chờ của học viên và màn hình theo dõi của tư vấn viên. Kiểm thử API đã bao phủ tranh chỗ, xác nhận lặp, hết hạn và hủy. Backend ghi danh cần MongoDB replica set hoặc Atlas để đảm bảo giao dịch giữ chỗ và tạo hóa đơn.
- [x] **2. AI tư vấn chọn lớp.** Dùng Gemini ở backend để đọc chủ đề, ngày, giờ và ngân sách. Kiểm tra dữ liệu AI, lọc trên khóa học và lớp thật, hiển thị phí và số chỗ. Có bộ lọc tay khi Gemini hết hạn mức hoặc chưa cấu hình. Nối kết quả với yêu cầu tư vấn và danh sách chờ.

Đặt `GEMINI_API_KEY` trong biến môi trường của backend để dùng AI. `GEMINI_MODEL` là tùy chọn, mặc định `gemini-2.5-flash-lite`. Bài kiểm thử tích hợp dùng phản hồi Gemini mô phỏng.
- [x] **3. Xin chuyển lớp.** Học viên chọn lớp cùng khóa và gửi yêu cầu. Quản lý duyệt sau khi kiểm tra lịch định kỳ, sĩ số, hóa đơn và lớp đang học. Kế toán xác nhận khi học phí thay đổi. Giữ mã hóa đơn, phiếu thu và điểm đã lưu khi chuyển. Nếu phát sinh khoản thu thừa, kế toán xử lý qua luồng hoàn tiền.

## Vận hành lớp

- [x] **4. Đề xuất lịch học bù.** Tìm phương án trong 15 ngày theo phòng, lịch giảng viên, số học viên trùng lịch và các buổi đã đổi lịch. Quản lý chọn phương án trong màn hình điều chỉnh buổi học. Backend kiểm tra lại phòng và lịch giảng viên khi lưu.
- [x] **5. Cảnh báo học viên cần hỗ trợ.** Hiển thị căn cứ từ hai buổi đã điểm danh gần nhất và điểm đã công bố cho giảng viên phụ trách. Có bản nháp AI, mẫu dự phòng và xác nhận trước khi gửi thông báo.
- [x] **6. AI hỏi đáp quy chế.** Quản trị viên đăng, chỉnh sửa và ngừng công bố từng mục quy chế. Học viên xem trích đoạn đã kiểm tra từ mục đang áp dụng và chuyển câu hỏi sang tư vấn viên khi cần. Cần nhập quy chế thực tế của trường trước khi sử dụng.

## Giảng dạy và học tập

- [x] **7. AI tạo câu hỏi từ bài giảng.** Giảng viên dán nội dung bài giảng để tạo bộ trắc nghiệm có chủ đề, đáp án, lời giải và trích đoạn nguyên văn. Có soạn thủ công, lưu nháp và công bố. Backend giữ kín đáp án đến khi nộp, chấm điểm và thống kê số lượt sai theo câu.
- [x] **8. Hồ sơ năng lực có minh chứng.** Giảng viên ghi nhận kỹ năng, mức đạt và minh chứng cho học viên trong lớp. Học viên xem hồ sơ cá nhân, bật hoặc thu hồi liên kết. Hồ sơ công khai chỉ hiển thị tên và minh chứng của kỹ năng đã đạt hoặc thành thạo.
- [ ] **9. AI lập kế hoạch ôn tập.** Dùng kết quả theo chủ đề và nhận xét đã công bố để đề xuất bài ôn theo tuần. Học viên xem căn cứ và đánh dấu tiến độ. Kiểm tra trường hợp dữ liệu ít và trường hợp Gemini tạm thời không dùng được.

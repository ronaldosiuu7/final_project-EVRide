from __future__ import annotations

import re
import unicodedata

from app.services.errors import ServiceError


# Nội dung quy định công khai dành riêng cho khách hàng.
# Tuyệt đối không đọc hoặc công khai tài liệu kỹ thuật/API nội bộ (docs/, README.md).
PUBLIC_POLICY_SOURCES: dict[str, str] = {
    "decisions": (
        "QUY ĐỊNH DỊCH VỤ THUÊ XE ĐIỆN EVRIDE\n\n"
        "1. Thời gian giữ xe: Sau khi giữ xe thành công, khách hàng có 30 phút để đến trạm nhận xe.\n"
        "2. Số chuyến hoạt động: Mỗi khách hàng chỉ có tối đa 01 lượt giữ chỗ hoặc chuyến thuê chưa hoàn tất tại cùng thời điểm.\n"
        "3. Điều kiện pin tối thiểu: Xe phải đạt tối thiểu 30% pin khi đặt giữ chỗ và khi bàn giao.\n"
        "4. Cách tính cước và chốt giá: Chuyến thuê áp dụng bảng giá được chốt tại thời điểm giữ xe "
        "(gồm mức cước cố định cho 30 phút đầu và đơn giá cho mỗi phút thêm; phần phút lẻ làm tròn lên). "
        "Thay đổi giá về sau không ảnh hưởng tới lượt đã giữ trước đó.\n"
        "5. Tiền cọc và số dư: Hệ thống kiểm tra số dư đủ tiền cọc và block 30 phút đầu khi giữ xe; "
        "tiền cọc được thu chính thức khi nhân viên bàn giao xe.\n"
        "6. Hủy giữ xe: Hủy hoặc để hết hạn trước khi nhận xe không mất phí, nhưng được tính vào hạn mức "
        "tối đa 3 lần hủy/hết hạn trong ngày.\n"
        "7. Trả xe khi thiếu số dư: Sau khi nhân viên tiếp nhận xe hợp lệ tại trạm, thời gian tính cước sẽ dừng. "
        "Khách hàng cần nạp bổ sung phần chênh lệch để hoàn tất quyết toán.\n"
        "8. Ví điện tử EVRide: Khách hàng có thể gửi yêu cầu nạp tiền trên ứng dụng; sau khi nhân viên xác nhận, "
        "số dư sẽ được cộng vào ví để đặt cọc và thanh toán chuyến thuê.\n"
    ),
    "contract": (
        "HƯỚNG DẪN NHẬN XE, TRẢ XE VÀ BẢO TRÌ EVRIDE\n\n"
        "1. Nhận xe tại trạm: Khách hàng đến đúng trạm đã giữ xe trong vòng 30 phút để nhân viên kiểm tra giấy tờ, "
        "tình trạng pin (>= 30%) và lập biên bản bàn giao.\n"
        "2. Trả xe tại trạm khác: Khách hàng có thể trả xe tại bất kỳ trạm EVRide nào đang mở cửa và còn chỗ trống. "
        "Nhân viên tại trạm sẽ tiếp nhận, kiểm tra tình trạng xe và quyết toán chuyến thuê.\n"
        "3. Xe đang bảo trì: Xe đang có phiếu bảo trì sẽ tạm ngừng cho thuê. Sau khi hoàn tất sửa chữa, "
        "quản lý sẽ kiểm tra lại trước khi mở trạng thái cho thuê.\n"
    ),
    "overview": (
        "GIỚI THIỆU MÔ HÌNH THUÊ XE ĐIỆN THEO TRẠM EVRIDE\n\n"
        "1. Thuê xe tức thời tại trạm: EVRide phục vụ nhu cầu giữ và nhận xe đang sẵn sàng tại các trạm trong khung giờ mở cửa; "
        "hiện chưa hỗ trợ đặt lịch trước nhiều ngày.\n"
        "2. Minh bạch chi phí: Giá thuê 30 phút đầu, giá mỗi phút thêm và tiền cọc được hiển thị rõ trên từng xe "
        "và chốt cố định ngay khi giữ xe thành công.\n"
        "3. Hỗ trợ khách hàng: Khi phát sinh sự cố trong quá trình sử dụng xe, khách hàng có thể gửi yêu cầu hỗ trợ "
        "kèm ảnh minh chứng trực tiếp trên ứng dụng để nhân viên tiếp nhận và xử lý.\n"
    ),
}


FAQS = [
    {
        "id": "hold",
        "question": "Tôi được giữ xe bao lâu?",
        "aliases": ["giữ xe bao lâu", "giữ chỗ bao lâu", "thời gian giữ xe"],
        "answer": "Bạn có 30 phút để đến nhận xe kể từ khi giữ xe thành công.",
        "source": "decisions",
        "source_title": "EVRide V1 – Cấu hình thời gian giữ xe",
    },
    {
        "id": "advance",
        "question": "Có đặt xe trước nhiều ngày không?",
        "aliases": ["đặt trước nhiều ngày", "đặt xe ngày mai", "đặt trước ngày"],
        "answer": "V1 chỉ hỗ trợ giữ xe đang có sẵn, chưa hỗ trợ đặt trước nhiều ngày.",
        "source": "overview",
        "source_title": "EVRide – Mô hình hoạt động",
    },
    {
        "id": "multiple",
        "question": "Tôi có thể thuê hai xe cùng lúc không?",
        "aliases": ["hai xe", "2 xe", "nhiều xe cùng lúc"],
        "answer": "Mỗi khách chỉ có tối đa một lượt giữ hoặc chuyến chưa giải quyết.",
        "source": "decisions",
        "source_title": "EVRide V1 – Mục 6: Số chuyến đang hoạt động",
    },
    {
        "id": "battery",
        "question": "Xe cần bao nhiêu pin để thuê?",
        "aliases": ["bao nhiêu pin", "pin tối thiểu", "pin dưới 30"],
        "answer": "Xe cần pin tối thiểu 30% khi đặt và khi bàn giao.",
        "source": "decisions",
        "source_title": "EVRide V1 – Mục 5: Pin tối thiểu",
    },
    {
        "id": "return_station",
        "question": "Tôi có thể trả xe ở trạm khác không?",
        "aliases": ["trả khác trạm", "trả xe ở trạm khác", "trả tại trạm khác"],
        "answer": "Có. Bạn có thể trả tại trạm đang hoạt động và còn chỗ; nhân viên phải kiểm tra nhận xe.",
        "source": "contract",
        "source_title": "EVRide – Mục 6: Nhận và trả xe",
    },
    {
        "id": "pricing",
        "question": "Giá thuê được tính thế nào?",
        "aliases": ["giá thuê", "tính tiền thuê", "cách tính cước"],
        "answer": "Chuyến dùng giá đã chốt: một mức cho 30 phút đầu, sau đó tính mỗi phút thêm; phần phút lẻ được làm tròn lên.",
        "source": "decisions",
        "source_title": "EVRide V1 – Mục 1: Tính tiền thuê",
    },
    {
        "id": "snapshot",
        "question": "Giá thay đổi có ảnh hưởng chuyến đã giữ không?",
        "aliases": ["giá thay đổi", "đổi giá", "tăng giá sau khi đặt"],
        "answer": "Chuyến đã giữ thành công dùng giá và tiền cọc được chốt tại thời điểm giữ.",
        "source": "decisions",
        "source_title": "EVRide V1 – Mục 2: Chốt giá",
    },
    {
        "id": "deposit",
        "question": "Tiền cọc được thu khi nào?",
        "aliases": ["tiền cọc", "thu cọc", "trừ cọc"],
        "answer": "Tiền cọc được thu khi bàn giao xe thành công. Khi giữ xe, hệ thống kiểm tra số dư đủ điều kiện.",
        "source": "decisions",
        "source_title": "EVRide V1 – Mục 3: Cọc và số dư",
    },
    {
        "id": "cancel",
        "question": "Hủy trước khi nhận có mất phí không?",
        "aliases": ["hủy có mất phí", "phí hủy", "hủy trước khi nhận"],
        "answer": "Hủy hoặc hết hạn trước pickup miễn phí, nhưng có tính vào hạn mức hủy/hết hạn trong ngày theo chính sách.",
        "source": "decisions",
        "source_title": "EVRide V1 – Mục 3 và 6: Hủy và hạn mức",
    },
    {
        "id": "insufficient",
        "question": "Trả xe mà thiếu tiền có tính thêm cước không?",
        "aliases": ["thiếu tiền", "chờ thanh toán", "không đủ tiền trả"],
        "answer": "Sau khi nhân viên tiếp nhận xe hợp lệ, cước được dừng. Chuyến chờ quyết toán và bạn cần bổ sung số tiền còn thiếu.",
        "source": "decisions",
        "source_title": "EVRide V1 – Mục 7: Trả xe khi thiếu tiền",
    },
    {
        "id": "wallet_payment",
        "question": "Ví điện tử EVRide hoạt động như thế nào?",
        "aliases": ["ví điện tử", "nạp tiền", "thanh toán", "nạp ví"],
        "answer": "Bạn có thể gửi yêu cầu nạp tiền vào ví EVRide ngay trên ứng dụng. Sau khi nhân viên xác nhận, số dư sẽ được cộng vào ví để đặt cọc và thanh toán chuyến thuê.",
        "source": "decisions",
        "source_title": "EVRide V1 – Mục 9: Thanh toán",
    },
    {
        "id": "maintenance",
        "question": "Xe đang bảo trì có được thuê không?",
        "aliases": ["xe bảo trì", "đang bảo trì", "xe đang sửa"],
        "answer": "Không. Hoàn tất phiếu vẫn cần quản lý kiểm tra và mở lại trạng thái xe trước khi có thể thuê.",
        "source": "contract",
        "source_title": "EVRide – Mục 9: Bảo trì",
    },
]


def normalize(text):
    text = text.lower().replace("đ", "d")
    text = "".join(
        char
        for char in unicodedata.normalize("NFD", text)
        if unicodedata.category(char) != "Mn"
    )
    return re.sub(r"[^a-z0-9]+", " ", text).strip()


def read_source(source_id):
    content = PUBLIC_POLICY_SOURCES.get(source_id)

    if content is None:
        raise ServiceError(404, "NOT_FOUND", "Không có nguồn này.")

    return content


def public_faq(item, source_url):
    # Không trả câu trả lời có link nguồn bị thiếu.
    read_source(item["source"])

    return {
        "id": item["id"],
        "question": item["question"],
        "answer": item["answer"],
        "sources": [
            {
                "title": item["source_title"],
                "url": source_url(item["source"]),
            }
        ],
    }


def answer(message, source_url):
    normalized = normalize(message)

    # Ưu tiên câu hỏi mẫu trùng hoàn toàn.
    exact = [
        item for item in FAQS
        if normalize(item["question"]) == normalized
    ]

    if exact:
        matched = exact
    else:
        padded = f" {normalized} "
        matched = [
            item
            for item in FAQS
            if any(
                f" {normalize(alias)} " in padded
                for alias in item["aliases"]
            )
        ]

    if len(matched) != 1:
        return {
            "reply": (
                "Tôi chưa xác định được một câu hỏi phù hợp. "
                "Bạn hãy hỏi riêng về giữ xe, pin, giá, cọc, "
                "trả xe, thanh toán hoặc bảo trì."
            ),
            "sources": [],
            "mode": "FAQ",
        }

    item = public_faq(matched[0], source_url)

    return {
        "reply": item["answer"],
        "sources": item["sources"],
        "mode": "FAQ",
    }
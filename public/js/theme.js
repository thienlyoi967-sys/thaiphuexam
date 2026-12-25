// Áp dụng giao diện trước khi trang hiển thị để tránh nháy màu.
try { document.documentElement.dataset.theme = localStorage.getItem('tp_theme') || 'navy'; } catch { /* bỏ qua */ }

import { formDialog, toast } from './ui.js';
import { t } from './i18n.js';
import { api, requireLogin } from './core.js';

/** Hộp thoại báo cáo một câu trả lời của AI cho quản trị viên. */
export function reportAnswer(answer) {
  if (!requireLogin()) return;
  formDialog({
    title: t('Báo cáo câu trả lời'),
    submit: 'Gửi báo cáo',
    fields: `<label>${t('Lý do')}<select name="reason">
        <option value="unsafe">${t('Nội dung không phù hợp hoặc gây hại')}</option>
        <option value="wrong">${t('Trả lời sai')}</option>
        <option value="other">${t('Lý do khác')}</option></select></label>
      <label>${t('Mô tả thêm (không bắt buộc)')}<textarea name="note" rows="3" maxlength="500"></textarea></label>`,
    onSubmit: async (data, dialog) => {
      await api('/api/reports', { method: 'POST', body: { ...data, excerpt: answer.slice(0, 4000) } });
      dialog.close();
      toast(t('Đã gửi báo cáo. Cảm ơn bạn!'), 'ok');
    }
  });
}

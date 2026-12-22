import { REVIEW_SHORTCUTS } from '../../reviewShortcuts';
import { Modal } from '../ui/Modal';
import { t } from '../../i18n';

export function ReviewShortcutSheet({ onClose }: { onClose: () => void }) {
  return (
    <Modal id="review-shortcuts" title={t('Keyboard shortcuts')} onClose={onClose}>
      <dl className="shortcut-list">
        {REVIEW_SHORTCUTS.map((item) => (
          <div key={item.label}>
            <dt>
              {item.keys.map((key) => (
                <kbd key={key} className="kbd">
                  {key}
                </kbd>
              ))}
            </dt>
            <dd>{item.label}</dd>
          </div>
        ))}
      </dl>
    </Modal>
  );
}

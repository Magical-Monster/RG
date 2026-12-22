import { useEffect, useState } from 'react';
import { AlertCircle, LoaderCircle, Save, X } from 'lucide-react';
import { api, errorMessage } from '../api';
import { useEditorStore } from '../store';

export function CloseConfirmModal() {
  const open = useEditorStore((state) => state.closePromptOpen);
  const projectName = useEditorStore((state) => state.project.name);
  const setClosePromptOpen = useEditorStore((state) => state.setClosePromptOpen);
  const saveCurrent = useEditorStore((state) => state.saveCurrent);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setSaving(false);
      setError('');
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || saving) return;
      event.preventDefault();
      event.stopPropagation();
      setClosePromptOpen(false);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, saving, setClosePromptOpen]);

  if (!open) return null;

  const saveAndClose = async () => {
    setSaving(true);
    setError('');
    const ok = await saveCurrent({ silent: true });
    if (!ok) {
      setSaving(false);
      setError('保存失败，请检查本地项目数据目录是否可写，然后重试。');
      return;
    }
    setClosePromptOpen(false);
    try {
      await api.confirmClose();
    } catch (caught) {
      setSaving(false);
      setClosePromptOpen(true);
      setError(errorMessage(caught));
    }
  };

  const discardAndClose = async () => {
    setSaving(true);
    setError('');
    setClosePromptOpen(false);
    try {
      await api.confirmClose();
    } catch (caught) {
      setSaving(false);
      setClosePromptOpen(true);
      setError(errorMessage(caught));
    }
  };

  return (
    <div
      className="modal-backdrop close-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) setClosePromptOpen(false);
      }}
    >
      <div className="modal-card close-modal" role="dialog" aria-modal="true" aria-labelledby="close-modal-title" data-testid="close-modal">
        <div className="modal-head">
          <div className="modal-title-wrap">
            <div className="modal-icon">
              <Save size={19} />
            </div>
            <div>
              <span className="panel-kicker">UNSAVED CHANGES</span>
              <h2 id="close-modal-title">是否保存当前作品？</h2>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn modal-close"
            disabled={saving}
            onClick={() => setClosePromptOpen(false)}
            aria-label="关闭"
            title="关闭"
          >
            <X size={17} />
          </button>
        </div>

        <div className="modal-body">
          <div className="close-summary">
            <strong>{projectName}</strong>
            <p>当前作品有尚未保存的修改。关闭应用前是否保存？</p>
          </div>
          <div className="modal-inline-note">
            选择“不保存”会丢弃本次修改，下次打开将回到上次保存的版本。
          </div>
          {error && (
            <div className="modal-alert error" data-testid="close-error">
              <AlertCircle size={17} />
              <div>
                <strong>操作失败</strong>
                <p>{error}</p>
              </div>
            </div>
          )}
        </div>

        <div className="modal-foot">
          <button
            type="button"
            className="btn btn-secondary btn-md"
            disabled={saving}
            onClick={() => setClosePromptOpen(false)}
            data-testid="close-cancel"
          >
            取消
          </button>
          <button
            type="button"
            className="btn btn-danger-ghost btn-md"
            disabled={saving}
            onClick={() => void discardAndClose()}
            data-testid="close-discard"
          >
            不保存
          </button>
          <button
            type="button"
            className="btn btn-primary btn-md"
            disabled={saving}
            onClick={() => void saveAndClose()}
            data-testid="close-save"
          >
            {saving ? <LoaderCircle size={16} className="spin" /> : <Save size={16} />}
            {saving ? '正在保存…' : '保存并退出'}
          </button>
        </div>
      </div>
    </div>
  );
}

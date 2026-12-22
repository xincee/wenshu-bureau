import React, { useEffect, useState } from 'react';
import {
  ADMIN_ITEM_CATEGORIES, ADMIN_ITEM_STATUS_LABEL, ADMIN_PHONE_STATUS_LABEL, ADMIN_SOCIAL_STATUS_LABEL,
  SAMPLE_STATUS_LABEL, api, today,
  type AdminItem, type AdminItemInput, type AdminItemMode, type AdminItemStatus, type AdminLog,
  type AdminPhoneInput, type AdminPhoneStatus, type AdminSocialAccountInput, type AdminSocialStatus,
  type FileRow, type SampleStatus,
} from './api';
import {
  ADMIN_ITEM_STATUS_LABEL_EN, ADMIN_PHONE_STATUS_LABEL_EN, ADMIN_SOCIAL_STATUS_LABEL_EN,
  SAMPLE_STATUS_LABEL_EN, adminCategoryLabel, adminStatusLabel,
} from '../core/adminMeta';
import { useLocale } from './i18n';
import { processSealImage } from './sealCutout';
import { attempt, Icon, Modal, toast } from './ui';

export function FilePickerField({
  label,
  fileId,
  fileName,
  onPick,
  placeholder,
}: {
  label?: string;
  fileId?: number | null;
  fileName?: string;
  onPick: (f: { id: number | null; name: string }) => void;
  placeholder: string;
}) {
  const { bi } = useLocale();
  const fieldLabel = label ?? bi('关联凭证文件（可选，如采购单 / 实名协议 / 照片）', 'Linked Evidence File (optional: PO / agreement / photo)');
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<FileRow[]>([]);
  useEffect(() => {
    if (!q.trim()) return setHits([]);
    const t = setTimeout(() => void api.query({ q, limit: 6 }).then(setHits), 200);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div className="form-row">
      <span>{fieldLabel}</span>
      {fileId ? (
        <div className="row gap center">
          <b>{fileName || bi(`文件 #${fileId}`, `File #${fileId}`)}</b>
          <button className="link small" type="button" onClick={() => onPick({ id: null, name: '' })}>{bi('取消关联', 'Unlink')}</button>
        </div>
      ) : (
        <>
          <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} />
          {hits.length > 0 && (
            <div className="hits">
              {hits.map((h) => (
                <div key={h.id} className="hit" onClick={() => { onPick({ id: h.id, name: h.name }); setQ(''); }}>
                  {h.name}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function PhoneModal({
  initial,
  devices,
  onClose,
  onSaved,
}: {
  initial: AdminPhoneInput & { fileName?: string };
  devices: AdminItem[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { bi, isEn } = useLocale();
  const [p, setP] = useState<AdminPhoneInput & { fileName?: string }>({ ...initial });
  const save = async () => {
    const res = await attempt(() => api.adminSavePhone(p), bi('已保存手机号', 'Phone number saved'));
    if (res) {
      await onSaved();
      onClose();
    }
  };
  return (
    <Modal
      title={<><Icon name="phone" /> {p.id ? bi('编辑工作手机号', 'Edit Work Phone') : bi('登记工作手机号', 'Add Work Phone')}</>}
      onClose={onClose}
      width={560}
      footer={<>
        <button className="btn" onClick={onClose}>{bi('取消', 'Cancel')}</button>
        <button className="btn btn-primary" onClick={save} data-testid="admin-phone-save">{bi('保存', 'Save')}</button>
      </>}
    >
      <div className="row gap">
        <label className="form-row grow"><span>{bi('手机号码 *', 'Phone Number *')}</span>
          <input className="input mono" value={p.phoneNumber} onChange={(e) => setP({ ...p, phoneNumber: e.target.value })} placeholder={bi('如 138-0013-8000 或 +1 310...', 'e.g. 138-0013-8000 or +1 310...')} autoFocus data-testid="phone-number-input" />
        </label>
        <label className="form-row grow"><span>{bi('用途标签', 'Usage Label')}</span>
          <input className="input" value={p.label ?? ''} onChange={(e) => setP({ ...p, label: e.target.value })} placeholder={bi('如 北美社媒主号 / 国内行政', 'e.g. US Social Main / Domestic Admin')} data-testid="phone-label-input" />
        </label>
      </div>
      <div className="row gap">
        <label className="form-row grow"><span>{bi('运营商', 'Carrier')}</span>
          <input className="input" value={p.carrier ?? ''} onChange={(e) => setP({ ...p, carrier: e.target.value })} placeholder={bi('中国移动 / 联通 / T-Mobile', 'China Mobile / Unicom / T-Mobile')} data-testid="phone-carrier-input" />
        </label>
        <label className="form-row grow"><span>{bi('地区 / 国家', 'Region / Country')}</span>
          <input className="input" value={p.region ?? ''} onChange={(e) => setP({ ...p, region: e.target.value })} placeholder={bi('中国大陆 / 美国 / 英国', 'Mainland China / US / UK')} />
        </label>
        <label className="form-row grow"><span>{bi('当前状态', 'Status')}</span>
          <select className="input" value={p.status ?? 'active'} onChange={(e) => setP({ ...p, status: e.target.value as AdminPhoneStatus })}>
            {(Object.keys(ADMIN_PHONE_STATUS_LABEL) as AdminPhoneStatus[]).map((k) => (
              <option key={k} value={k}>{adminStatusLabel(ADMIN_PHONE_STATUS_LABEL, ADMIN_PHONE_STATUS_LABEL_EN, k, isEn)}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="row gap">
        <label className="form-row grow"><span>{bi('当前保管人', 'Current Holder')}</span>
          <input className="input" value={p.holder ?? ''} onChange={(e) => setP({ ...p, holder: e.target.value })} placeholder={bi('谁拿着这张卡', 'Who holds this SIM')} data-testid="phone-holder-input" />
        </label>
        <label className="form-row grow"><span>{bi('实名登记人', 'Registered Name')}</span>
          <input className="input" value={p.realName ?? ''} onChange={(e) => setP({ ...p, realName: e.target.value })} placeholder={bi('营业厅实名主体', 'Carrier real-name holder')} />
        </label>
      </div>
      <div className="row gap">
        <label className="form-row grow"><span>{bi('关联实体工作手机（来自物料台账）', 'Linked Physical Phone (from Assets)')}</span>
          <select
            className="input"
            value={p.deviceItemId ?? ''}
            onChange={(e) => {
              const id = e.target.value ? Number(e.target.value) : null;
              const dev = devices.find((d) => d.id === id);
              setP({ ...p, deviceItemId: id, deviceLabel: dev ? dev.name : p.deviceLabel });
            }}
            data-testid="phone-device-select"
          >
            <option value="">{bi('不从物料台账选 / 手填型号', 'None / enter model manually')}</option>
            {devices.map((d) => <option key={d.id} value={d.id}>{d.code ? `${d.code} · ` : ''}{d.name}</option>)}
          </select>
        </label>
        <label className="form-row grow"><span>{bi('续费/年审提醒日期（同步到期提醒）', 'Renewal / Review Date (syncs to Reminders)')}</span>
          <input className="input" type="date" value={p.renewDate ?? ''} onChange={(e) => setP({ ...p, renewDate: e.target.value })} data-testid="phone-renew-input" />
        </label>
      </div>
      <div className="row gap">
        <label className="form-row grow"><span>{bi('套餐资费', 'Plan & Tariff')}</span>
          <input className="input" value={p.planInfo ?? ''} onChange={(e) => setP({ ...p, planInfo: e.target.value })} placeholder={bi('如 39元保号 / 国际漫游包', 'e.g. Basic keep-alive / Roaming pack')} />
        </label>
        {!p.deviceItemId && (
          <label className="form-row grow"><span>{bi('所在手机型号（手填）', 'Phone Model (manual)')}</span>
            <input className="input" value={p.deviceLabel ?? ''} onChange={(e) => setP({ ...p, deviceLabel: e.target.value })} placeholder={bi('如 iPhone 15 #2', 'e.g. iPhone 15 #2')} />
          </label>
        )}
      </div>
      <FilePickerField fileId={p.fileId} fileName={p.fileName} onPick={(f) => setP({ ...p, fileId: f.id, fileName: f.name })} placeholder={bi('搜 Vektor 内办理单/实名图…', 'Search receipts or ID docs in Vektor…')} />
      <label className="form-row"><span>{bi('备注', 'Notes')}</span>
        <input className="input" value={p.note ?? ''} onChange={(e) => setP({ ...p, note: e.target.value })} placeholder={bi('PIN 码说明、流量限制、漫游注意事项…', 'PIN notes, data limits, roaming details…')} />
      </label>
    </Modal>
  );
}

export function SocialAccountModal({
  initial,
  platforms,
  onClose,
  onSaved,
}: {
  initial: AdminSocialAccountInput & { phoneLabel?: string };
  platforms: string[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { bi, isEn } = useLocale();
  const [a, setA] = useState<AdminSocialAccountInput & { phoneLabel?: string }>({ ...initial });
  const save = async () => {
    const res = await attempt(() => api.adminSaveSocialAccount(a), bi('已保存社媒账号', 'Social account saved'));
    if (res) {
      await onSaved();
      onClose();
    }
  };
  return (
    <Modal
      title={<><Icon name="share" /> {a.id ? bi('编辑社媒账号', 'Edit Social Account') : bi('绑定社媒账号', 'Bind Social Account')} {a.phoneLabel ? `· ${a.phoneLabel}` : ''}</>}
      onClose={onClose}
      width={560}
      footer={<>
        <button className="btn" onClick={onClose}>{bi('取消', 'Cancel')}</button>
        <button className="btn btn-primary" onClick={save} data-testid="social-acc-save">{bi('保存', 'Save')}</button>
      </>}
    >
      <div className="row gap">
        <label className="form-row grow"><span>{bi('平台 *', 'Platform *')}</span>
          <input className="input" list="admin-platform-list" value={a.platform} onChange={(e) => setA({ ...a, platform: e.target.value })} data-testid="social-acc-platform" />
          <datalist id="admin-platform-list">{platforms.map((p) => <option key={p} value={p} />)}</datalist>
        </label>
        <label className="form-row grow"><span>{bi('账号名称 / 昵称 *', 'Account Name / Nickname *')}</span>
          <input className="input" value={a.accountName} onChange={(e) => setA({ ...a, accountName: e.target.value })} placeholder={bi('如 Rayone Official', 'e.g. Rayone Official')} autoFocus data-testid="social-acc-name" />
        </label>
      </div>
      <div className="row gap">
        <label className="form-row grow"><span>{bi('Handle / 账号 ID', 'Handle / Account ID')}</span>
          <input className="input mono" value={a.handle ?? ''} onChange={(e) => setA({ ...a, handle: e.target.value })} placeholder="@rayonewheels" data-testid="social-acc-handle" />
        </label>
        <label className="form-row grow"><span>{bi('所属品牌 / 业务线', 'Brand / Business Line')}</span>
          <input className="input" value={a.brand ?? ''} onChange={(e) => setA({ ...a, brand: e.target.value })} placeholder={bi('如 KS ROCK / 自主品牌', 'e.g. KS ROCK / House Brand')} data-testid="social-acc-brand" />
        </label>
        <label className="form-row grow"><span>{bi('运营状态', 'Status')}</span>
          <select className="input" value={a.status ?? 'active'} onChange={(e) => setA({ ...a, status: e.target.value as AdminSocialStatus })}>
            {(Object.keys(ADMIN_SOCIAL_STATUS_LABEL) as AdminSocialStatus[]).map((k) => (
              <option key={k} value={k}>{adminStatusLabel(ADMIN_SOCIAL_STATUS_LABEL, ADMIN_SOCIAL_STATUS_LABEL_EN, k, isEn)}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="row gap">
        <label className="form-row grow"><span>{bi('日常运营人', 'Operator')}</span>
          <input className="input" value={a.operator ?? ''} onChange={(e) => setA({ ...a, operator: e.target.value })} placeholder={bi('实际发帖剪辑同事', 'Team member posting / editing')} data-testid="social-acc-operator" />
        </label>
        <label className="form-row grow"><span>{bi('绑定恢复邮箱', 'Recovery Email')}</span>
          <input className="input mono" value={a.boundEmail ?? ''} onChange={(e) => setA({ ...a, boundEmail: e.target.value })} placeholder="ops@example.com" />
        </label>
      </div>
      <div className="row gap">
        <label className="form-row grow"><span>{bi('主页链接', 'Profile URL')}</span>
          <input className="input mono" value={a.profileUrl ?? ''} onChange={(e) => setA({ ...a, profileUrl: e.target.value })} placeholder="https://..." />
        </label>
        <label className="form-row grow"><span>{bi('粉丝量级', 'Followers')}</span>
          <input className="input" value={a.followers ?? ''} onChange={(e) => setA({ ...a, followers: e.target.value })} placeholder={bi('如 12.4k', 'e.g. 12.4k')} />
        </label>
      </div>
      <label className="form-row"><span>{bi('密码保险箱条目名称（不在此处存明文密码）', 'Vault Entry Hint (never store plaintext passwords here)')}</span>
        <input className="input" value={a.vaultHint ?? ''} onChange={(e) => setA({ ...a, vaultHint: e.target.value })} placeholder={bi('例如：TikTok北美主号，对应保险箱记录名', 'e.g. TikTok US Main — matching Vault entry name')} />
      </label>
      <label className="form-row"><span>{bi('备注', 'Notes')}</span>
        <input className="input" value={a.note ?? ''} onChange={(e) => setA({ ...a, note: e.target.value })} placeholder={bi('养号注意、风控记录、蓝V认证进度…', 'Warm-up notes, risk flags, verification status…')} />
      </label>
    </Modal>
  );
}

export function ItemModal({
  initial,
  onClose,
  onSaved,
}: {
  initial: AdminItemInput & { fileName?: string; hasSealPin?: boolean };
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { bi, isEn } = useLocale();
  const [it, setIt] = useState<AdminItemInput & { fileName?: string; hasSealPin?: boolean }>({
    sealMm: 42,
    ...initial,
    sealPin: undefined,
  });
  const [rawSealSrc, setRawSealSrc] = useState<string>(initial.sealImage ?? '');
  const [cutout, setCutout] = useState(false);
  const [threshold, setThreshold] = useState(34);
  const [clearPin, setClearPin] = useState(false);

  useEffect(() => {
    if (!rawSealSrc) return;
    let alive = true;
    if (!cutout && rawSealSrc.startsWith('data:image/png;base64,')) {
      setIt((prev) => ({ ...prev, sealImage: rawSealSrc }));
      return;
    }
    void processSealImage(rawSealSrc, { cutout, threshold, enhanceRed: true, trim: true })
      .then((png) => {
        if (alive) setIt((prev) => ({ ...prev, sealImage: png }));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [rawSealSrc, cutout, threshold]);

  const pickSealImg = async () => {
    const picked = await attempt(() => api.adminPickImageFile());
    if (!picked) return;
    const isPng = picked.dataUrl.startsWith('data:image/png;base64,');
    setCutout(!isPng);
    setRawSealSrc(picked.dataUrl);
  };

  const save = async () => {
    const payload: AdminItemInput = {
      ...it,
      sealPin: clearPin ? '' : it.sealPin && it.sealPin.trim() ? it.sealPin.trim() : undefined,
    };
    const res = await attempt(() => api.adminSaveItem(payload), bi('已保存物料/资产', 'Asset / supply saved'));
    if (res) {
      await onSaved();
      onClose();
    }
  };

  const isSealCat = it.category === '证件印章';

  return (
    <Modal
      title={<><Icon name="box" /> {it.id ? bi('编辑物料 / 资产', 'Edit Asset / Supply') : bi('登记物料 / 资产', 'Add Asset / Supply')}</>}
      onClose={onClose}
      width={600}
      footer={<>
        <button className="btn" onClick={onClose}>{bi('取消', 'Cancel')}</button>
        <button className="btn btn-primary" onClick={save} data-testid="admin-item-save">{bi('保存', 'Save')}</button>
      </>}
    >
      <div className="row gap">
        <label className="form-row grow"><span>{bi('物料 / 资产名称 *', 'Asset / Item Name *')}</span>
          <input className="input" value={it.name} onChange={(e) => setIt({ ...it, name: e.target.value })} placeholder={bi('如 公司公章 / iPhone 15 / 轮毂彩页', 'e.g. Company Seal / iPhone 15 / Brochures')} autoFocus data-testid="item-name-input" />
        </label>
        <label className="form-row"><span>{bi('资产编号', 'Asset Code')}</span>
          <input className="input mono" value={it.code ?? ''} onChange={(e) => setIt({ ...it, code: e.target.value })} placeholder="XZ-001" style={{ width: 130 }} data-testid="item-code-input" />
        </label>
      </div>
      <div className="row gap">
        <label className="form-row grow"><span>{bi('分类', 'Category')}</span>
          <select className="input" value={it.category ?? '办公耗材'} onChange={(e) => setIt({ ...it, category: e.target.value })} data-testid="item-cat-select">
            {ADMIN_ITEM_CATEGORIES.map((c) => <option key={c} value={c}>{adminCategoryLabel(c, isEn)}</option>)}
          </select>
        </label>
        <label className="form-row grow"><span>{bi('管理方式', 'Tracking Mode')}</span>
          <select className="input" value={it.mode ?? 'reusable'} onChange={(e) => setIt({ ...it, mode: e.target.value as AdminItemMode })} data-testid="item-mode-select">
            <option value="reusable">{bi('可借还资产（设备/印章/样品）', 'Reusable Asset (gear / seal / sample)')}</option>
            <option value="consumable">{bi('消耗品（领完不还）', 'Consumable (no return)')}</option>
          </select>
        </label>
        <label className="form-row grow"><span>{bi('状态', 'Status')}</span>
          <select className="input" value={it.status ?? 'normal'} onChange={(e) => setIt({ ...it, status: e.target.value as AdminItemStatus })}>
            {(Object.keys(ADMIN_ITEM_STATUS_LABEL) as AdminItemStatus[]).map((k) => (
              <option key={k} value={k}>{adminStatusLabel(ADMIN_ITEM_STATUS_LABEL, ADMIN_ITEM_STATUS_LABEL_EN, k, isEn)}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="row gap">
        <label className="form-row grow"><span>{bi('登记总数', 'Total Quantity')}</span>
          <input className="input mono" type="number" min={0} value={it.totalQty ?? 1} onChange={(e) => setIt({ ...it, totalQty: Number(e.target.value) })} data-testid="item-total-input" />
        </label>
        <label className="form-row grow"><span>{bi('单位', 'Unit')}</span>
          <input className="input" value={it.unit ?? '件'} onChange={(e) => setIt({ ...it, unit: e.target.value })} placeholder={bi('台 / 盒 / 枚', 'pcs / box / unit')} data-testid="item-unit-input" />
        </label>
        <label className="form-row grow"><span>{bi('低库存预警阈值（0=不提醒）', 'Low-Stock Threshold (0 = off)')}</span>
          <input className="input mono" type="number" min={0} value={it.minStock ?? 0} onChange={(e) => setIt({ ...it, minStock: Number(e.target.value) })} data-testid="item-min-input" />
        </label>
      </div>
      <div className="row gap">
        <label className="form-row grow"><span>{bi('规格型号', 'Specs / Model')}</span>
          <input className="input" value={it.spec ?? ''} onChange={(e) => setIt({ ...it, spec: e.target.value })} placeholder={bi('如 256G 美版 / 42mm 铜质', 'e.g. 256GB US / 42mm Brass')} />
        </label>
        <label className="form-row grow"><span>{bi('存放位置', 'Storage Location')}</span>
          <input className="input" value={it.location ?? ''} onChange={(e) => setIt({ ...it, location: e.target.value })} placeholder={bi('如 保险柜 1 格 / 货架 B2', 'e.g. Safe Slot 1 / Shelf B2')} />
        </label>
        <label className="form-row grow"><span>{bi('默认保管人', 'Default Custodian')}</span>
          <input className="input" value={it.custodian ?? ''} onChange={(e) => setIt({ ...it, custodian: e.target.value })} placeholder={bi('行政/法人/固定保管人', 'Admin / legal rep / custodian')} />
        </label>
      </div>
      <div className="row gap">
        <label className="form-row grow"><span>{bi('供应商 / 印刷厂（可选）', 'Supplier / Printer (optional)')}</span>
          <input className="input" value={it.supplier ?? ''} onChange={(e) => setIt({ ...it, supplier: e.target.value })} placeholder={bi('如 义乌XX印刷厂 / 京东企业购', 'e.g. Print Vendor / Corporate Store')} data-testid="item-supplier-input" />
        </label>
        <label className="form-row grow"><span>{bi('参考单价 / 起订量（可选）', 'Ref. Unit Price / MOQ (optional)')}</span>
          <input className="input" value={it.unitPrice ?? ''} onChange={(e) => setIt({ ...it, unitPrice: e.target.value })} placeholder={bi('如 ¥18/本 · MOQ 500', 'e.g. ¥18/unit · MOQ 500')} data-testid="item-price-input" />
        </label>
      </div>
      <label className="form-row"><span>{bi('到期 / 年检 / 复审日（营业执照/车检/灭火器）', 'Expiry / Inspection / Review Date (license / vehicle / extinguisher)')}</span>
        <input className="input" type="date" value={it.expireDate ?? ''} onChange={(e) => setIt({ ...it, expireDate: e.target.value })} data-testid="item-expire-date" />
      </label>

      {isSealCat && (
        <div className="v5-seal-config-box">
          <div className="row between center">
            <b>{bi('电子印章底图与口令（用于软件内直接盖章）', 'Digital Seal Artwork & PIN (for in-app stamping)')}</b>
            <div className="row gap">
              <button type="button" className="btn btn-xs" onClick={pickSealImg} data-testid="item-seal-pick">{bi('导入印章图 / 白底拍照', 'Import Seal Image / Photo')}</button>
              {it.sealImage && (
                <button type="button" className="btn btn-xs" onClick={() => { setRawSealSrc(''); setIt({ ...it, sealImage: '' }); }}>
                  {bi('清空图', 'Clear Image')}
                </button>
              )}
            </div>
          </div>
          {rawSealSrc && (
            <div className="v5-cutout-row">
              <div className="v5-cutout-preview">
                <img src={it.sealImage || rawSealSrc} alt="seal-preview" />
              </div>
              <div className="grow" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <label className="checkbox small">
                  <input type="checkbox" checked={cutout} onChange={(e) => setCutout(e.target.checked)} data-testid="seal-cutout-toggle" />
                  {bi('白底红章自动抠图去背景（如果是现成透明 PNG 可关闭）', 'Auto-remove white background from red seal (disable for transparent PNG)')}
                </label>
                {cutout && (
                  <label className="form-row small">
                    <span>{bi(`去底灵敏度 (${threshold})`, `Background Removal Sensitivity (${threshold})`)}</span>
                    <input type="range" min={12} max={75} value={threshold} onChange={(e) => setThreshold(Number(e.target.value))} />
                  </label>
                )}
              </div>
            </div>
          )}
          <div className="row gap">
            <label className="form-row grow"><span>{bi('默认印章直径 (mm)', 'Default Seal Diameter (mm)')}</span>
              <input className="input mono" type="number" min={15} max={120} value={it.sealMm ?? 42} onChange={(e) => setIt({ ...it, sealMm: Number(e.target.value) })} />
            </label>
            <label className="form-row grow"><span>{initial.hasSealPin ? bi('更新用印口令（留空保持不变）', 'Update Seal PIN (leave blank to keep)') : bi('用印口令保护（可选）', 'Seal PIN Protection (optional)')}</span>
              <input
                className="input"
                type="password"
                disabled={clearPin}
                value={it.sealPin ?? ''}
                onChange={(e) => setIt({ ...it, sealPin: e.target.value })}
                placeholder={initial.hasSealPin ? bi('已设口令；输入新值可修改', 'PIN set; enter new value to change') : bi('不设则直接用印', 'Leave blank to stamp without PIN')}
                data-testid="item-seal-pin"
              />
            </label>
          </div>
          {initial.hasSealPin && (
            <label className="checkbox small">
              <input type="checkbox" checked={clearPin} onChange={(e) => setClearPin(e.target.checked)} />
              {bi('清除当前用印口令', 'Clear current seal PIN')}
            </label>
          )}
        </div>
      )}

      <FilePickerField fileId={it.fileId} fileName={it.fileName} onPick={(f) => setIt({ ...it, fileId: f.id, fileName: f.name })} placeholder={bi('搜 Vektor 内备案回执/发票/设计源文件…', 'Search filings, invoices, or source files…')} />
      <label className="form-row"><span>{bi('备注', 'Notes')}</span>
        <input className="input" value={it.note ?? ''} onChange={(e) => setIt({ ...it, note: e.target.value })} placeholder={bi('采购日期、序列号、注意事项…', 'Purchase date, serial number, notes…')} />
      </label>
    </Modal>
  );
}

export function CheckoutModal({ item, onClose, onSaved }: { item: AdminItem; onClose: () => void; onSaved: () => Promise<void> }) {
  const { bi, isEn } = useLocale();
  const [qty, setQty] = useState(1);
  const [person, setPerson] = useState('');
  const [department, setDepartment] = useState('');
  const [purpose, setPurpose] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [counterparty, setCounterparty] = useState('');
  const [trackingNo, setTrackingNo] = useState('');
  const [sampleStatus, setSampleStatus] = useState<SampleStatus>('');
  const [followUpDate, setFollowUpDate] = useState('');
  const [fileId, setFileId] = useState<number | null>(null);
  const [fileName, setFileName] = useState('');
  const [note, setNote] = useState('');
  const submit = async () => {
    const res = await attempt(
      () => api.adminCheckoutItem({ itemId: item.id, qty, person, department, purpose, dueDate, counterparty, trackingNo, sampleStatus, followUpDate, fileId, note }),
      item.mode === 'reusable' ? bi('已登记借出', 'Checkout recorded') : bi('已登记领用出库', 'Issue recorded'),
    );
    if (res) {
      await onSaved();
      onClose();
    }
  };
  return (
    <Modal
      title={`${item.mode === 'reusable' ? bi('借出 / 外带登记', 'Check Out / Take Out') : bi('领用 / 寄样出库', 'Issue / Ship Sample')} · ${item.name}`}
      onClose={onClose}
      width={520}
      footer={<>
        <button className="btn" onClick={onClose}>{bi('取消', 'Cancel')}</button>
        <button className="btn btn-primary" onClick={submit} data-testid="checkout-submit">{item.mode === 'reusable' ? bi('确认借出', 'Confirm Checkout') : bi('确认领用', 'Confirm Issue')}</button>
      </>}
    >
      <div className="muted small">{bi('当前可用库存：', 'Available stock: ')}<b>{item.availableQty} {item.unit}</b>{bi(`（总数 ${item.totalQty} ${item.unit}）`, ` (Total ${item.totalQty} ${item.unit})`)}</div>
      <div className="row gap">
        <label className="form-row grow"><span>{bi('内部领用 / 经办人 *', 'Internal Recipient / Handler *')}</span>
          <input className="input" value={person} onChange={(e) => setPerson(e.target.value)} placeholder={bi('同事姓名', 'Employee name')} autoFocus data-testid="checkout-person" />
        </label>
        <label className="form-row"><span>{bi('数量 *', 'Quantity *')}</span>
          <input className="input mono" type="number" min={1} max={item.availableQty} value={qty} onChange={(e) => setQty(Number(e.target.value))} style={{ width: 100 }} data-testid="checkout-qty" />
        </label>
      </div>
      <div className="row gap">
        <label className="form-row grow"><span>{bi('部门 / 小组', 'Department / Team')}</span>
          <input className="input" value={department} onChange={(e) => setDepartment(e.target.value)} placeholder={bi('如 海外运营组', 'e.g. Overseas Ops')} />
        </label>
        {item.mode === 'reusable' && (
          <label className="form-row grow"><span>{bi('预计归还日（同步到期提醒）', 'Expected Return Date (syncs to Reminders)')}</span>
            <input className="input" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} min={today()} data-testid="checkout-due" />
          </label>
        )}
      </div>
      <label className="form-row"><span>{bi('用途说明', 'Purpose')}</span>
        <input className="input" value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder={bi('如 广交会布展 / 达人寄样评测', 'e.g. Trade show / Influencer review sample')} data-testid="checkout-purpose" />
      </label>
      <div className="row gap">
        <label className="form-row grow"><span>{bi('外部收件方 / 达人 / 单位（可选，不污染员工名）', 'External Recipient / Creator / Org (optional)')}</span>
          <input className="input" value={counterparty} onChange={(e) => setCounterparty(e.target.value)} placeholder={bi('外部客户或达人昵称', 'Client or creator name')} data-testid="checkout-counterparty" />
        </label>
        <label className="form-row grow"><span>{bi('快递单号（可选）', 'Tracking No. (optional)')}</span>
          <input className="input mono" value={trackingNo} onChange={(e) => setTrackingNo(e.target.value)} placeholder={bi('顺丰 / DHL 单号', 'SF / DHL tracking no.')} data-testid="checkout-tracking" />
        </label>
      </div>
      <div className="row gap">
        <label className="form-row grow"><span>{bi('寄样状态（寄样时选填）', 'Sample Status (optional)')}</span>
          <select className="input" value={sampleStatus} onChange={(e) => setSampleStatus(e.target.value as SampleStatus)} data-testid="checkout-sample-status">
            {(Object.keys(SAMPLE_STATUS_LABEL) as SampleStatus[]).map((k) => (
              <option key={k || 'none'} value={k}>{adminStatusLabel(SAMPLE_STATUS_LABEL, SAMPLE_STATUS_LABEL_EN, k, isEn)}</option>
            ))}
          </select>
        </label>
        <label className="form-row grow"><span>{bi('跟进 / 催片提醒日', 'Follow-up Reminder Date')}</span>
          <input className="input" type="date" value={followUpDate} onChange={(e) => setFollowUpDate(e.target.value)} data-testid="checkout-followup" />
        </label>
      </div>
      <FilePickerField label={bi('外带审批截图 / 快递面单（可选）', 'Approval Screenshot / Waybill (optional)')} fileId={fileId} fileName={fileName} onPick={(f) => { setFileId(f.id); setFileName(f.name); }} placeholder={bi('搜 Vektor 内快递单/审批图…', 'Search waybills or approval screenshots…')} />
      <label className="form-row"><span>{bi('备注', 'Notes')}</span>
        <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
    </Modal>
  );
}

export function RestockModal({ item, onClose, onSaved }: { item: AdminItem; onClose: () => void; onSaved: () => Promise<void> }) {
  const { bi } = useLocale();
  const [qty, setQty] = useState(1);
  const [person, setPerson] = useState('');
  const [supplier, setSupplier] = useState(item.supplier || '');
  const [unitPrice, setUnitPrice] = useState(item.unitPrice || '');
  const [fileId, setFileId] = useState<number | null>(null);
  const [fileName, setFileName] = useState('');
  const [note, setNote] = useState('');
  const submit = async () => {
    const res = await attempt(() => api.adminRestockItem(item.id, qty, person, note, { fileId, supplier, unitPrice }), bi('已补货入库', 'Restock recorded'));
    if (res) {
      await onSaved();
      onClose();
    }
  };
  return (
    <Modal
      title={`${bi('补货入库', 'Restock')} · ${item.name}`}
      onClose={onClose}
      width={460}
      footer={<>
        <button className="btn" onClick={onClose}>{bi('取消', 'Cancel')}</button>
        <button className="btn btn-primary" onClick={submit} data-testid="restock-submit">{bi('确认入库', 'Confirm Restock')}</button>
      </>}
    >
      <div className="row gap">
        <label className="form-row grow"><span>{bi(`增加数量 (${item.unit}) *`, `Add Quantity (${item.unit}) *`)}</span>
          <input className="input mono" type="number" min={1} value={qty} onChange={(e) => setQty(Number(e.target.value))} autoFocus />
        </label>
        <label className="form-row grow"><span>{bi('经办人', 'Handler')}</span>
          <input className="input" value={person} onChange={(e) => setPerson(e.target.value)} placeholder={bi('如 行政采购', 'e.g. Admin Procurement')} />
        </label>
      </div>
      <div className="row gap">
        <label className="form-row grow"><span>{bi('供应商', 'Supplier')}</span>
          <input className="input" value={supplier} onChange={(e) => setSupplier(e.target.value)} placeholder={bi('同步更新物料供应商', 'Also updates item supplier')} />
        </label>
        <label className="form-row grow"><span>{bi('采购单价', 'Unit Price')}</span>
          <input className="input" value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} placeholder={bi('如 ¥16/份', 'e.g. ¥16/unit')} />
        </label>
      </div>
      <FilePickerField label={bi('采购清单 / 发票文件（可选）', 'Purchase List / Invoice (optional)')} fileId={fileId} fileName={fileName} onPick={(f) => { setFileId(f.id); setFileName(f.name); }} placeholder={bi('搜 Vektor 内发票/送货单…', 'Search invoices or delivery notes…')} />
      <label className="form-row"><span>{bi('备注', 'Notes')}</span>
        <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder={bi('采购批次说明', 'Batch notes')} />
      </label>
    </Modal>
  );
}

export function ReturnModal({ log, onClose, onSaved }: { log: AdminLog; onClose: () => void; onSaved: () => Promise<void> }) {
  const { bi } = useLocale();
  const [qty, setQty] = useState(log.remainingQty);
  const [fileId, setFileId] = useState<number | null>(null);
  const [fileName, setFileName] = useState('');
  const [note, setNote] = useState('');
  const submit = async () => {
    const res = await attempt(() => api.adminReturnLoan(log.id, qty, note, { fileId }), bi('已办理归还', 'Return recorded'));
    if (res) {
      await onSaved();
      onClose();
    }
  };
  return (
    <Modal
      title={`${bi('办理归还', 'Return Item')} · ${log.itemName}`}
      onClose={onClose}
      width={460}
      footer={<>
        <button className="btn" onClick={onClose}>{bi('取消', 'Cancel')}</button>
        <button className="btn btn-primary" onClick={submit} data-testid="return-submit">{bi('确认归还', 'Confirm Return')}</button>
      </>}
    >
      <div className="muted small">{bi('借用人：', 'Borrower: ')}<b>{log.person}</b> · {bi('尚余未还：', 'Remaining: ')}<b>{log.remainingQty} {log.itemUnit}</b></div>
      <label className="form-row"><span>{bi(`本次归还数量 (${log.itemUnit}) *`, `Return Quantity (${log.itemUnit}) *`)}</span>
        <input className="input mono" type="number" min={1} max={log.remainingQty} value={qty} onChange={(e) => setQty(Number(e.target.value))} autoFocus data-testid="return-qty" />
      </label>
      <FilePickerField label={bi('归还验收图 / 外出用印底单（可选）', 'Return Inspection Photo / Seal Receipt (optional)')} fileId={fileId} fileName={fileName} onPick={(f) => { setFileId(f.id); setFileName(f.name); }} placeholder={bi('搜 Vektor 内归还回执…', 'Search return receipts…')} />
      <label className="form-row"><span>{bi('归还验收备注', 'Return Inspection Notes')}</span>
        <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder={bi('配件齐全、屏幕完好…', 'All accessories intact, good condition…')} />
      </label>
    </Modal>
  );
}

export function AdjustModal({
  item,
  openLoans,
  onClose,
  onSaved,
}: {
  item: AdminItem;
  openLoans: AdminLog[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { bi } = useLocale();
  const [mode, setMode] = useState<'set_stock' | 'loss' | 'writeoff_loan'>(openLoans.length ? 'loss' : 'set_stock');
  const [newTotalQty, setNewTotalQty] = useState(item.totalQty);
  const [deltaQty, setDeltaQty] = useState(1);
  const [closeLoanId, setCloseLoanId] = useState<number>(openLoans[0]?.id ?? 0);
  const [person, setPerson] = useState('');
  const [purpose, setPurpose] = useState('');
  const [fileId, setFileId] = useState<number | null>(null);
  const [fileName, setFileName] = useState('');
  const [note, setNote] = useState('');

  const submit = async () => {
    const res = await attempt(
      () =>
        api.adminAdjustItem({
          itemId: item.id,
          mode,
          newTotalQty: mode === 'set_stock' ? newTotalQty : undefined,
          deltaQty: mode !== 'set_stock' ? deltaQty : undefined,
          closeLoanId: mode === 'writeoff_loan' ? closeLoanId : undefined,
          person,
          purpose,
          note,
          fileId,
        }),
      bi('已完成盘点 / 核销记账', 'Stock adjustment recorded'),
    );
    if (res) {
      await onSaved();
      onClose();
    }
  };

  return (
    <Modal
      title={<><Icon name="clipboard" /> {bi('盘点 / 报损核销', 'Stocktake / Write-off')} · {item.name}</>}
      onClose={onClose}
      width={500}
      footer={<>
        <button className="btn" onClick={onClose}>{bi('取消', 'Cancel')}</button>
        <button className="btn btn-primary" onClick={submit} data-testid="adjust-submit">{bi('确认平账', 'Confirm Adjustment')}</button>
      </>}
    >
      <div className="muted small">{bi('当前台账：在库 ', 'Current stock: In stock ')}<b>{item.availableQty}</b> / {bi('总数 ', 'Total ')}<b>{item.totalQty}</b> {item.unit}{item.openLoanQty > 0 ? bi(`（外借未还 ${item.openLoanQty}${item.unit}）`, ` (On loan: ${item.openLoanQty} ${item.unit})`) : ''}</div>
      <label className="form-row"><span>{bi('调整方式', 'Adjustment Mode')}</span>
        <select className="input" value={mode} onChange={(e) => setMode(e.target.value as any)} data-testid="adjust-mode-select">
          <option value="set_stock">{bi('实盘校准总库存（盘盈 / 盘亏 / 核对一致）', 'Calibrate Total Stock (Physical Count)')}</option>
          <option value="loss">{bi('在库损坏 / 丢卡 / 过期报损核销', 'In-Stock Damage / Loss / Expiry Write-off')}</option>
          {openLoans.length > 0 && <option value="writeoff_loan">{bi('外借转赠 / 现场损毁平账（消掉未还借出）', 'Loan Gifted / Damaged Write-off (Close Open Loan)')}</option>}
        </select>
      </label>
      {mode === 'set_stock' && (
        <label className="form-row"><span>{bi(`实盘后资产总数 (${item.unit}) *`, `Counted Total Stock (${item.unit}) *`)}</span>
          <input className="input mono" type="number" min={item.openLoanQty} value={newTotalQty} onChange={(e) => setNewTotalQty(Number(e.target.value))} data-testid="adjust-total-input" />
        </label>
      )}
      {mode === 'loss' && (
        <label className="form-row"><span>{bi(`报损 / 核销数量 (${item.unit}) *`, `Write-off Quantity (${item.unit}) *`)}</span>
          <input className="input mono" type="number" min={1} max={Math.max(1, item.availableQty)} value={deltaQty} onChange={(e) => setDeltaQty(Number(e.target.value))} data-testid="adjust-delta-input" />
        </label>
      )}
      {mode === 'writeoff_loan' && (
        <>
          <label className="form-row"><span>{bi('选择要核销的外借记录 *', 'Select Open Loan to Write Off *')}</span>
            <select className="input" value={closeLoanId} onChange={(e) => setCloseLoanId(Number(e.target.value))} data-testid="adjust-loan-select">
              {openLoans.map((l) => (
                <option key={l.id} value={l.id}>{l.person} · {bi('未还', 'Open')} {l.remainingQty}{l.itemUnit} ({l.purpose || bi('借出', 'Loan')})</option>
              ))}
            </select>
          </label>
          <label className="form-row"><span>{bi(`核销数量 (${item.unit}) *`, `Write-off Quantity (${item.unit}) *`)}</span>
            <input className="input mono" type="number" min={1} value={deltaQty} onChange={(e) => setDeltaQty(Number(e.target.value))} data-testid="adjust-delta-input" />
          </label>
        </>
      )}
      <div className="row gap">
        <label className="form-row grow"><span>{bi('经办盘点人', 'Stocktake Handler')}</span>
          <input className="input" value={person} onChange={(e) => setPerson(e.target.value)} placeholder={bi('如 行政盘点', 'e.g. Admin Stocktake')} />
        </label>
        <label className="form-row grow"><span>{bi('原因说明', 'Reason')}</span>
          <input className="input" value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder={bi('如 展会现场赠客户 / 丢卡注销', 'e.g. Gifted at trade show / Lost card')} data-testid="adjust-purpose-input" />
        </label>
      </div>
      <FilePickerField label={bi('报损拍照 / 盘点表（可选）', 'Damage Photo / Stocktake Sheet (optional)')} fileId={fileId} fileName={fileName} onPick={(f) => { setFileId(f.id); setFileName(f.name); }} placeholder={bi('搜 Vektor 内盘点照片…', 'Search stocktake photos…')} />
      <label className="form-row"><span>{bi('备注', 'Notes')}</span>
        <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
    </Modal>
  );
}

export function CabinetSealModal({ seal, onClose, onSaved }: { seal: AdminItem; onClose: () => void; onSaved: () => Promise<void> }) {
  const { bi } = useLocale();
  const [person, setPerson] = useState('');
  const [department, setDepartment] = useState('');
  const [counterparty, setCounterparty] = useState('');
  const [purpose, setPurpose] = useState('');
  const [approver, setApprover] = useState('');
  const [copies, setCopies] = useState(2);
  const [crossPage, setCrossPage] = useState(false);
  const [sealPin, setSealPin] = useState('');
  const [fileId, setFileId] = useState<number | null>(null);
  const [fileName, setFileName] = useState('');
  const [note, setNote] = useState('');

  const submit = async () => {
    const res = await attempt(
      () =>
        api.adminRecordSeal({
          itemId: seal.id,
          mode: 'cabinet',
          person,
          department,
          counterparty,
          purpose,
          approver,
          copies,
          crossPage,
          fileId,
          sealPin: seal.hasSealPin ? sealPin : undefined,
          note,
        }),
      bi('已记入在柜用印台账', 'Physical seal usage recorded'),
    );
    if (res) {
      await onSaved();
      onClose();
    }
  };

  return (
    <Modal
      title={<><Icon name="review" /> {bi('在柜用印登记', 'Log Physical Seal Usage')} · {seal.name}</>}
      onClose={onClose}
      width={520}
      footer={<>
        <button className="btn" onClick={onClose}>{bi('取消', 'Cancel')}</button>
        <button className="btn btn-primary" onClick={submit} data-testid="cabinet-seal-submit">{bi('确认用印', 'Confirm Seal')}</button>
      </>}
    >
      <div className="muted small">{bi('登记实体印章在公司内盖章流水（不扣减在库数量，建议同步关联用印后扫描件或骑缝照）。', 'Log in-office physical seal usage (does not deduct stock; linking a scan or perforation photo is recommended).')}</div>
      <div className="row gap">
        <label className="form-row grow"><span>{bi('申请人 *', 'Applicant *')}</span>
          <input className="input" value={person} onChange={(e) => setPerson(e.target.value)} placeholder={bi('员工姓名', 'Employee name')} autoFocus data-testid="cabinet-seal-person" />
        </label>
        <label className="form-row grow"><span>{bi('部门', 'Department')}</span>
          <input className="input" value={department} onChange={(e) => setDepartment(e.target.value)} placeholder={bi('业务 / 财务 / 采购', 'Sales / Finance / Procurement')} />
        </label>
      </div>
      <label className="form-row"><span>{bi('对方单位', 'Counterparty')}</span>
        <input className="input" value={counterparty} onChange={(e) => setCounterparty(e.target.value)} placeholder={bi('如 XX有限公司', 'e.g. Acme Co., Ltd.')} data-testid="cabinet-seal-counterparty" />
      </label>
      <div className="row gap">
        <label className="form-row grow"><span>{bi('用印文件与事由 *', 'Document & Purpose *')}</span>
          <input className="input" value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder={bi('如 年度购销合同', 'e.g. Annual Sales Contract')} data-testid="cabinet-seal-purpose" />
        </label>
        <label className="form-row"><span>{bi('批准人', 'Approver')}</span>
          <input className="input" value={approver} onChange={(e) => setApprover(e.target.value)} placeholder={bi('审批人', 'Approver')} style={{ width: 120 }} data-testid="cabinet-seal-approver" />
        </label>
      </div>
      <div className="row gap center">
        <label className="form-row grow"><span>{bi('盖章份数', 'Copies')}</span>
          <input className="input mono" type="number" min={1} value={copies} onChange={(e) => setCopies(Number(e.target.value))} data-testid="cabinet-seal-copies" />
        </label>
        <label className="checkbox small" style={{ marginTop: 18 }}>
          <input type="checkbox" checked={crossPage} onChange={(e) => setCrossPage(e.target.checked)} data-testid="cabinet-seal-crosspage" />
          {bi('已加盖骑缝章', 'Cross-page seal applied')}
        </label>
      </div>
      {seal.hasSealPin && (
        <label className="form-row"><span>{bi('用印口令 *', 'Seal PIN *')}</span>
          <input className="input" type="password" value={sealPin} onChange={(e) => setSealPin(e.target.value)} placeholder={bi('输入该印章保护口令', 'Enter seal PIN')} data-testid="cabinet-seal-pin" />
        </label>
      )}
      <FilePickerField label={bi('用印后合同扫描件 / 审批截图（强烈建议关联）', 'Stamped Scan / Approval Screenshot (recommended)')} fileId={fileId} fileName={fileName} onPick={(f) => { setFileId(f.id); setFileName(f.name); }} placeholder={bi('搜 Vektor 内盖章扫描件/审批图…', 'Search stamped scans or approvals…')} />
      <label className="form-row"><span>{bi('备注', 'Notes')}</span>
        <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
    </Modal>
  );
}

export function BatchCheckoutModal({
  items,
  onClose,
  onSaved,
}: {
  items: AdminItem[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { bi, isEn } = useLocale();
  const availableItems = items.filter((i) => i.status !== 'retired' && i.availableQty > 0);
  const [selectedQty, setSelectedQty] = useState<Record<number, number>>({});
  const [person, setPerson] = useState('');
  const [department, setDepartment] = useState('');
  const [purpose, setPurpose] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [counterparty, setCounterparty] = useState('');
  const [note, setNote] = useState('');

  const togglePick = (it: AdminItem, checked: boolean) => {
    setSelectedQty((prev) => {
      const next = { ...prev };
      if (checked) next[it.id] = 1;
      else delete next[it.id];
      return next;
    });
  };

  const picks = Object.entries(selectedQty)
    .map(([id, qty]) => ({ itemId: Number(id), qty }))
    .filter((x) => x.qty > 0);

  const submit = async () => {
    if (!picks.length) return toast(bi('请先勾选至少一件要打包领用的物料', 'Select at least one item to bundle for checkout'), 'error');
    const res = await attempt(
      () => api.adminBatchCheckout({ items: picks, person, department, purpose, dueDate, counterparty, note }),
      bi(`已完成 ${picks.length} 项物料批量打包出库`, `Checked out ${picks.length} bundled item(s)`),
    );
    if (res) {
      await onSaved();
      onClose();
    }
  };

  return (
    <Modal
      title={<><Icon name="layers" /> {bi('展会 / 外拍批量打包借出', 'Batch Pack Checkout (Events / Shoots)')}</>}
      onClose={onClose}
      width={620}
      footer={<>
        <span className="muted small">{bi(`已选 ${picks.length} 项物料（将生成同一批号，支持后续整批核对归还）`, `${picks.length} item(s) selected (grouped under one batch ID for bulk return)`)}</span>
        <span className="spacer" />
        <button className="btn" onClick={onClose}>{bi('取消', 'Cancel')}</button>
        <button className="btn btn-primary" onClick={submit} data-testid="batch-checkout-submit">{bi('确认打包借出', 'Confirm Batch Checkout')}</button>
      </>}
    >
      <div className="row gap">
        <label className="form-row grow"><span>{bi('领用人 / 带队人 *', 'Lead / Recipient *')}</span>
          <input className="input" value={person} onChange={(e) => setPerson(e.target.value)} placeholder={bi('员工姓名', 'Employee name')} autoFocus data-testid="batch-checkout-person" />
        </label>
        <label className="form-row grow"><span>{bi('部门 / 活动组', 'Department / Team')}</span>
          <input className="input" value={department} onChange={(e) => setDepartment(e.target.value)} placeholder={bi('展会组 / 外拍组', 'Events / Production Team')} />
        </label>
        <label className="form-row grow"><span>{bi('统一预计归还日', 'Expected Return Date')}</span>
          <input className="input" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} min={today()} data-testid="batch-checkout-due" />
        </label>
      </div>
      <div className="row gap">
        <label className="form-row grow"><span>{bi('活动 / 用途说明 *', 'Event / Purpose *')}</span>
          <input className="input" value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder={bi('如 2026 秋季广交会 / 户外轮毂拍摄', 'e.g. Autumn Trade Fair / Outdoor Shoot')} data-testid="batch-checkout-purpose" />
        </label>
        <label className="form-row grow"><span>{bi('外部接收方（可选）', 'External Recipient (optional)')}</span>
          <input className="input" value={counterparty} onChange={(e) => setCounterparty(e.target.value)} />
        </label>
      </div>
      <div className="v5-batch-pick-list">
        {!availableItems.length ? (
          <div className="muted small">{bi('暂无可领用的在库物料。', 'No in-stock items available.')}</div>
        ) : (
          availableItems.map((it) => {
            const checked = selectedQty[it.id] !== undefined;
            return (
              <div key={it.id} className={`v5-batch-pick-row ${checked ? 'is-on' : ''}`} data-testid="batch-pick-row">
                <label className="checkbox grow">
                  <input type="checkbox" checked={checked} onChange={(e) => togglePick(it, e.target.checked)} />
                  <b>{it.name}</b>
                  <span className="pill">{adminCategoryLabel(it.category, isEn)}</span>
                  <span className="muted small">{bi('可用', 'Avail.')} {it.availableQty} {it.unit}</span>
                </label>
                {checked && (
                  <input
                    className="input input-sm mono"
                    type="number"
                    min={1}
                    max={it.availableQty}
                    value={selectedQty[it.id]}
                    onChange={(e) => setSelectedQty((prev) => ({ ...prev, [it.id]: Number(e.target.value) }))}
                    style={{ width: 78 }}
                  />
                )}
              </div>
            );
          })
        )}
      </div>
      <label className="form-row"><span>{bi('装箱备注', 'Packing Notes')}</span>
        <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder={bi('箱号、配件核对说明…', 'Box numbers, accessory checklist…')} />
      </label>
    </Modal>
  );
}

import React, { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Copy, FileText, ShieldCheck } from 'lucide-react'
import {
  BAISHOU_CLIENT_PRIVACY_POLICY_MARKDOWN,
  BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN,
  parseAgreementMarkdownBlocks,
  type AgreementInlineRun,
  type AgreementMarkdownBlock
} from '@baishou/shared'
import { Button } from '../Button/Button'
import { Modal } from '../Modal/Modal'
import { useToast } from '../Toast/useToast'

export const OFFICIAL_SUPPORT_EMAIL = 'ansontrio1004@gmail.com'

function renderInlineRuns(runs: AgreementInlineRun[]): React.ReactNode {
  return runs.map((run, idx) => {
    if (run.type === 'strong') {
      return <strong key={idx}>{run.text}</strong>
    }
    if (run.type === 'code') {
      return (
        <code
          key={idx}
          style={{
            padding: '1px 5px',
            borderRadius: 4,
            background: 'var(--bg-surface-normal)',
            fontFamily: 'monospace',
            fontSize: '0.9em'
          }}
        >
          {run.text}
        </code>
      )
    }
    return <React.Fragment key={idx}>{run.text}</React.Fragment>
  })
}

function renderMarkdownBlocks(blocks: AgreementMarkdownBlock[]): React.ReactNode {
  return blocks.map((block, index) => {
    if (block.type === 'divider') {
      return (
        <hr
          key={index}
          style={{
            border: 'none',
            borderTop: '1px solid var(--border-subtle)',
            margin: '6px 0'
          }}
        />
      )
    }
    if (block.type === 'heading') {
      return (
        <div
          key={index}
          style={{
            fontWeight: 600,
            color: 'var(--text-primary)',
            marginTop: block.level <= 2 ? 6 : 2,
            fontSize: block.level === 1 ? '1.08em' : '1em'
          }}
        >
          {renderInlineRuns(block.runs)}
        </div>
      )
    }
    if (block.type === 'list-item') {
      return (
        <div
          key={index}
          style={{
            display: 'flex',
            gap: 6,
            paddingLeft: block.indent === 1 ? 14 : 0
          }}
        >
          <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{block.marker}</span>
          <div style={{ flex: 1 }}>{renderInlineRuns(block.runs)}</div>
        </div>
      )
    }
    return (
      <p key={index} style={{ margin: 0 }}>
        {renderInlineRuns(block.runs)}
      </p>
    )
  })
}

export const AboutCloudLegalSection: React.FC = () => {
  const { t } = useTranslation()
  const toast = useToast()
  const [activeDoc, setActiveDoc] = useState<'none' | 'client-privacy' | 'cloud-agreement'>('none')

  const clientPolicyTitle = t('privacy.client_policy_modal_title', '白守客户端隐私政策')
  const cloudAgreementTitle = t(
    'official_cloud.agreement_modal_title',
    '白守云同步用户服务协议与隐私保护声明'
  )

  const clientPolicyBlocks = useMemo(
    () =>
      parseAgreementMarkdownBlocks(BAISHOU_CLIENT_PRIVACY_POLICY_MARKDOWN, {
        omitDuplicateH1Title: clientPolicyTitle
      }),
    [clientPolicyTitle]
  )

  const cloudAgreementBlocks = useMemo(
    () =>
      parseAgreementMarkdownBlocks(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN, {
        omitDuplicateH1Title: cloudAgreementTitle
      }),
    [cloudAgreementTitle]
  )

  const handleCopyEmail = async () => {
    try {
      await navigator.clipboard.writeText(OFFICIAL_SUPPORT_EMAIL)
      toast.showSuccess(
        t('official_cloud.toast_copied_email', '已复制官方联系邮箱：ansontrio1004@gmail.com')
      )
    } catch {
      toast.showError(t('common.copy_failed', '复制失败，请手动复制'))
    }
  }

  const activeTitle = activeDoc === 'client-privacy' ? clientPolicyTitle : cloudAgreementTitle
  const activeBlocks = activeDoc === 'client-privacy' ? clientPolicyBlocks : cloudAgreementBlocks

  return (
    <>
      <section className="about-surface-card">
        <div className="about-flat-section about-flat-section-only">
          <div className="about-flat-label">
            {t('privacy.client_policy_label', '客户端隐私政策')}
          </div>
          <button
            type="button"
            className="about-flat-link-row"
            onClick={() => setActiveDoc('client-privacy')}
          >
            <div className="about-license-content">
              <span className="about-license-title">
                {t('privacy.client_policy_link', '《白守客户端隐私政策》')}
              </span>
              <span className="about-license-subtitle">
                {t(
                  'privacy.client_policy_desc',
                  '点击查看本地存储、直连 AI、局域网互传与系统权限完整说明'
                )}
              </span>
            </div>
            <ShieldCheck size={18} className="about-flat-link-trailing" />
          </button>
        </div>
      </section>

      <section className="about-surface-card">
        <div className="about-flat-section about-flat-section-only">
          <div className="about-flat-label">
            {t('about.cloud_agreement_label', '服务协议与隐私声明')}
          </div>
          <button
            type="button"
            className="about-flat-link-row"
            onClick={() => setActiveDoc('cloud-agreement')}
          >
            <div className="about-license-content">
              <span className="about-license-title">
                {t('official_cloud.agree_link', '《用户服务协议与隐私保护声明》')}
              </span>
              <span className="about-license-subtitle">
                {t('about.cloud_agreement_desc', '点击查看完整零知识加密条款与用户权益说明')}
              </span>
            </div>
            <FileText size={18} className="about-flat-link-trailing" />
          </button>
        </div>
      </section>

      <section className="about-surface-card">
        <div className="about-flat-section about-flat-section-only">
          <div className="about-flat-label">
            {t('about.official_support_email_label', '官方客服与隐私联系邮箱')}
          </div>
          <button
            type="button"
            className="about-flat-link-row"
            onClick={() => void handleCopyEmail()}
          >
            <div className="about-license-content">
              <span className="about-license-title">{OFFICIAL_SUPPORT_EMAIL}</span>
              <span className="about-license-subtitle">
                {t('about.official_support_email_hint', '点击一键复制邮箱地址')}
              </span>
            </div>
            <Copy size={18} className="about-flat-link-trailing" />
          </button>
        </div>
      </section>

      <Modal
        isOpen={activeDoc !== 'none'}
        onClose={() => setActiveDoc('none')}
        title={activeTitle}
        zIndex={10000}
        animation="fade"
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 620 }}>
          <article
            style={{
              maxHeight: '58vh',
              overflowY: 'auto',
              paddingRight: 8,
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              fontSize: 'var(--settings-font-desc-size, 13px)',
              lineHeight: 1.65,
              color: 'var(--text-secondary)'
            }}
          >
            {renderMarkdownBlocks(activeBlocks)}
          </article>
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <Button
              type="button"
              variant="outlined"
              size="small"
              onClick={() => setActiveDoc('none')}
            >
              {t('common.close', '关闭')}
            </Button>
          </div>
        </div>
      </Modal>
    </>
  )
}

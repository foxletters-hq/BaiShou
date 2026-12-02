import React, { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  AlertTriangle,
  Image,
  Keyboard,
  Maximize2,
  MessageSquare,
  PenLine,
  ScanText,
  ShieldCheck
} from 'lucide-react'
import { useSettingsStore } from '@baishou/store'
import {
  Button,
  DEFAULT_DIARY_EDITOR_SHORTCUTS,
  DIARY_SHORTCUT_ACTION_IDS,
  findShortcutConflicts,
  isMacPlatform,
  Modal,
  normalizeDiaryEditorShortcuts,
  SettingsHelpIconButton,
  SettingsPageChrome,
  Switch,
  useToast
} from '@baishou/ui'
import { DiaryEditorShortcutsModal } from './DiaryEditorShortcutsModal'
import { DiaryHeadingColorSettings } from './DiaryHeadingColorSettings'
import pane from './GeneralSettingsPane.module.css'
import styles from './DiaryEditorSettingsPane.module.css'

export const DiaryEditorSettingsPane: React.FC = () => {
  const { t } = useTranslation()
  const toast = useToast()
  const compressImagesOnInsert = useSettingsStore((s) => s.compressImagesOnInsert)
  const setCompressImagesOnInsert = useSettingsStore((s) => s.setCompressImagesOnInsert)
  const newDiaryFocusFragment = useSettingsStore((s) => s.newDiaryFocusFragment)
  const setNewDiaryFocusFragment = useSettingsStore((s) => s.setNewDiaryFocusFragment)
  const rawShortcuts = useSettingsStore((s) => s.diaryEditorShortcuts)
  const setDiaryEditorShortcut = useSettingsStore((s) => s.setDiaryEditorShortcut)
  const resetDiaryEditorShortcut = useSettingsStore((s) => s.resetDiaryEditorShortcut)
  const resetAllDiaryEditorShortcuts = useSettingsStore((s) => s.resetAllDiaryEditorShortcuts)
  const headingColors = useSettingsStore((s) => s.headingColors)
  const setDiaryHeadingColor = useSettingsStore((s) => s.setDiaryHeadingColor)
  const resetDiaryHeadingColor = useSettingsStore((s) => s.resetDiaryHeadingColor)
  const resetAllDiaryHeadingColors = useSettingsStore((s) => s.resetAllDiaryHeadingColors)

  const [shortcutsModalOpen, setShortcutsModalOpen] = useState(false)
  const [compressHelpOpen, setCompressHelpOpen] = useState(false)
  const isMac = useMemo(() => isMacPlatform(), [])
  const shortcuts = useMemo(() => normalizeDiaryEditorShortcuts(rawShortcuts), [rawShortcuts])
  const conflicts = useMemo(() => findShortcutConflicts(shortcuts), [shortcuts])

  const customizedCount = useMemo(
    () =>
      DIARY_SHORTCUT_ACTION_IDS.filter((id) => shortcuts[id] !== DEFAULT_DIARY_EDITOR_SHORTCUTS[id])
        .length,
    [shortcuts]
  )
  const hasCustomShortcuts = customizedCount > 0
  const conflictCount = Object.keys(conflicts).length

  const handleResetAll = () => {
    resetAllDiaryEditorShortcuts()
    toast.showSuccess(t('settings.diary_editor_shortcuts_reset_done', '已恢复默认快捷键'))
  }

  const handleResetAllHeadingColors = () => {
    resetAllDiaryHeadingColors()
    toast.showSuccess(t('settings.diary_editor_heading_colors_reset_done', '已恢复默认标题颜色'))
  }

  return (
    <div
      className="settings-pane settings-pane-full"
      style={{
        flex: 1,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden'
      }}
    >
      <SettingsPageChrome title={t('settings.diary_editor_title', '日记编辑器')}>
        <div className={pane.container}>
          <div className={pane.stackGroup}>
            <div className={pane.sectionLabelRow}>
              <h3 className={pane.sectionLabel}>
                {t('settings.diary_editor_writing_section', '书写体验')}
              </h3>
            </div>
            <section className={pane.cardSection}>
              <div className={pane.cardBody}>
                <div
                  className={`settings-list-tile settings-list-tile-noclick ${styles.settingsTile}`}
                >
                  <div className="settings-list-tile-leading">
                    <PenLine size={20} />
                  </div>
                  <div className="settings-list-tile-content">
                    <div className={styles.tileTitleRow}>
                      <span className="settings-list-tile-title">
                        {t(
                          'settings.diary_editor_focus_fragment_title',
                          '新建今日日记时打开独立空白片段（专注书写）'
                        )}
                      </span>
                    </div>
                    <span className="settings-list-tile-subtitle">
                      {t(
                        'settings.diary_editor_focus_fragment_desc',
                        '开启后，点击新建将打开空白编辑页专注记录当下，保存时自动按时间合并至今日日记并返回列表；关闭则直接打开今日全文续写'
                      )}
                    </span>
                  </div>
                  <Switch
                    checked={Boolean(newDiaryFocusFragment)}
                    aria-label={t(
                      'settings.diary_editor_focus_fragment_title',
                      '新建今日日记时打开独立空白片段（专注书写）'
                    )}
                    onChange={(e) => setNewDiaryFocusFragment(e.target.checked)}
                  />
                </div>
              </div>
            </section>
          </div>

          <div className={pane.stackGroup}>
            <div className={pane.sectionLabelRow}>
              <h3 className={pane.sectionLabel}>
                {t('settings.diary_editor_media_section', '图片与附件')}
              </h3>
            </div>
            <section className={pane.cardSection}>
              <div className={pane.cardBody}>
                <div
                  className={`settings-list-tile settings-list-tile-noclick ${styles.settingsTile}`}
                >
                  <div className="settings-list-tile-leading">
                    <Image size={20} />
                  </div>
                  <div className="settings-list-tile-content">
                    <div className={styles.tileTitleRow}>
                      <span className="settings-list-tile-title">
                        {t('settings.diary_editor_compress_images', '日记与对话图片自动缩放压缩')}
                      </span>
                      <SettingsHelpIconButton
                        aria-label={t(
                          'settings.diary_editor_compress_help_aria',
                          '查看图片自动缩放压缩规则'
                        )}
                        size={16}
                        onActivate={() => setCompressHelpOpen(true)}
                      />
                    </div>
                    <span className="settings-list-tile-subtitle">
                      {t(
                        'settings.diary_editor_compress_images_desc',
                        '自动缩放并高清压缩插图以节省空间，关闭后始终保存原图'
                      )}
                    </span>
                  </div>
                  <Switch
                    checked={compressImagesOnInsert !== false}
                    aria-label={t(
                      'settings.diary_editor_compress_images',
                      '日记与对话图片自动缩放压缩'
                    )}
                    onChange={(e) => setCompressImagesOnInsert(e.target.checked)}
                  />
                </div>
              </div>
            </section>
          </div>

          <DiaryHeadingColorSettings
            headingColors={headingColors}
            onSetHeadingColor={setDiaryHeadingColor}
            onResetHeadingColor={resetDiaryHeadingColor}
            onResetAllHeadingColors={handleResetAllHeadingColors}
          />

          <div className={pane.stackGroup}>
            <div className={pane.sectionLabelRow}>
              <h3 className={pane.sectionLabel}>
                {t('settings.diary_editor_interaction_section', '交互与快捷键')}
              </h3>
            </div>
            <section className={pane.cardSection}>
              <div className={pane.cardBody}>
                <div
                  className={`settings-list-tile settings-list-tile-noclick ${styles.settingsTile}`}
                >
                  <div className="settings-list-tile-leading">
                    <Keyboard size={20} />
                  </div>
                  <div className="settings-list-tile-content">
                    <div className={styles.tileTitleRow}>
                      <span className="settings-list-tile-title">
                        {t('settings.diary_editor_shortcuts_title', '编辑器快捷键')}
                      </span>
                      {hasCustomShortcuts ? (
                        <span className={styles.statusPill}>
                          {t(
                            'settings.diary_editor_shortcuts_customized_count',
                            '已自定义 {{count}} 项',
                            { count: customizedCount }
                          )}
                        </span>
                      ) : null}
                      {conflictCount > 0 ? (
                        <span className={`${styles.statusPill} ${styles.statusPillWarning}`}>
                          <AlertTriangle size={12} aria-hidden />
                          {t('settings.diary_editor_shortcuts_conflict_count', '{{count}} 项冲突', {
                            count: conflictCount
                          })}
                        </span>
                      ) : null}
                    </div>
                    <span className="settings-list-tile-subtitle">
                      {t(
                        'settings.diary_editor_shortcuts_summary_desc',
                        '自定义日记编辑器的保存、查找替换与 Markdown 排版组合键（共 11 项）'
                      )}
                    </span>
                  </div>
                  <div className={styles.tileActions}>
                    {hasCustomShortcuts ? (
                      <Button
                        type="button"
                        variant="outlined"
                        size="small"
                        onClick={handleResetAll}
                      >
                        {t('settings.restore_default', '恢复默认')}
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      variant="outlined"
                      size="small"
                      onClick={() => setShortcutsModalOpen(true)}
                    >
                      {t('settings.diary_editor_shortcuts_configure', '配置快捷键')}
                    </Button>
                  </div>
                </div>
              </div>
            </section>
          </div>
        </div>
      </SettingsPageChrome>

      <Modal
        isOpen={compressHelpOpen}
        onClose={() => setCompressHelpOpen(false)}
        title={t('settings.diary_editor_compress_help_title', '图片自动缩放压缩规则')}
        animation="fade"
        closeOnOverlayClick
        className={styles.compressHelpModal}
        zIndex={10050}
      >
        <div className={styles.compressHelpBody}>
          <p className={styles.compressHelpIntro}>
            {t(
              'settings.diary_editor_compress_help_intro',
              '开启后，粘贴或导入图片时将按以下策略兼顾画质与存储空间：'
            )}
          </p>
          <div className={styles.compressRuleList}>
            {[
              {
                key: 'photo',
                Icon: Maximize2,
                title: t(
                  'settings.diary_editor_compress_help_rule_photo_title',
                  '普通照片高清缩放'
                ),
                desc: t(
                  'settings.diary_editor_compress_help_rule_photo_desc',
                  '长边等比限制在 2560px 内，并以 88% 高清质量保存为 JPG，浏览与放大依然清晰。'
                )
              },
              {
                key: 'long',
                Icon: ScanText,
                title: t('settings.diary_editor_compress_help_rule_long_title', '超长截图护字不糊'),
                desc: t(
                  'settings.diary_editor_compress_help_rule_long_desc',
                  '聊天记录、网页长图按短边 1440px 保护，避免整图压缩导致文字发糊。'
                )
              },
              {
                key: 'lossless',
                Icon: ShieldCheck,
                title: t(
                  'settings.diary_editor_compress_help_rule_lossless_title',
                  '小图与特殊格式保留原样'
                ),
                desc: t(
                  'settings.diary_editor_compress_help_rule_lossless_desc',
                  '512KB 内小图、含透明通道的 PNG/WebP、动态 GIF 与 SVG 矢量图不作二次压缩。'
                )
              },
              {
                key: 'scope',
                Icon: MessageSquare,
                title: t(
                  'settings.diary_editor_compress_help_rule_scope_title',
                  '同时作用于日记与 AI 对话'
                ),
                desc: t(
                  'settings.diary_editor_compress_help_rule_scope_desc',
                  '对日记插图与对话图片附件均生效；关闭开关后，两处都将始终保存原图。'
                )
              }
            ].map(({ key, Icon, title, desc }) => (
              <div key={key} className={styles.compressRuleCard}>
                <div className={styles.compressRuleIconBox} aria-hidden>
                  <Icon size={16} />
                </div>
                <div className={styles.compressRuleContent}>
                  <div className={styles.compressRuleTitle}>{title}</div>
                  <p className={styles.compressRuleDesc}>{desc}</p>
                </div>
              </div>
            ))}
          </div>
          <div className={styles.compressHelpFooter}>
            <Button
              type="button"
              variant="outlined"
              size="small"
              onClick={() => setCompressHelpOpen(false)}
            >
              {t('common.got_it', '知道了')}
            </Button>
          </div>
        </div>
      </Modal>

      <DiaryEditorShortcutsModal
        isOpen={shortcutsModalOpen}
        onClose={() => setShortcutsModalOpen(false)}
        isMac={isMac}
        shortcuts={shortcuts}
        conflicts={conflicts}
        hasCustomShortcuts={hasCustomShortcuts}
        onSetShortcut={setDiaryEditorShortcut}
        onResetShortcut={resetDiaryEditorShortcut}
        onResetAll={handleResetAll}
      />
    </div>
  )
}

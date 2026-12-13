import type { SyncStageMessages } from '../sections/sync';

export const jaSync: SyncStageMessages = {
  eyebrow: '04 · ローカルファーストとマルチデバイス同期',
  title: '中核となる記憶データを同期し、各端末で索引を自動復元',
  badge: '公式クラウド E2EE · 自前 S3 / WebDAV',
  lead: '記憶はいつも手元の端末に保存されます。マルチデバイス同期を有効にすると、Markdown の日記原文・添付画像・人物や出来事のつながりを復元するためのグラフデータ（JSON）を差分同期し、ローカルの意味ベクトル索引は各端末で自動再構築されます。エンドツーエンド暗号化の「白守公式クラウド」を選ぶことも、自前の S3 や WebDAV へ無料で直結することもできます。',
  features: [
    {
      title: '記憶データを差分同期し、索引は各端末で復元',
      desc: '日記の Markdown・添付画像・関係グラフデータ（JSON）を端末間で差分同期。どの端末でも人物や出来事の文脈をそのまま復元し、ローカルベクトル索引を自動構築します。',
    },
    {
      title: '白守公式クラウド · ゼロ知識 E2EE 暗号化',
      desc: '必要なときだけ選べる公式ホスティング。送信前に端末内で AES-256-GCM 暗号化し、クラウドは暗号文のみを保管。履歴タイムマシンも備えています。',
    },
    {
      title: '自前 S3 / WebDAV · プライベートストレージ直結',
      desc: '永久に無料開放。HTTPS 経由で Markdown 日記・添付画像・グラフデータをそのまま自分の非公開バケットや NAS へ差分同期できます。',
    },
  ],
  demo: {
    windowTitle: 'マルチデバイス同期デモ',
    channelAria: '同期方式を切り替え',
    replayLabel: '再生し直す',
    pcTitle: 'メイン PC · ローカル庫',
    pcSub: '日記 · 画像 · グラフデータ',
    localIndexLabel: 'ローカル意味ベクトル索引',
    localOnlyTag: '各端末のローカルで自動構築',
    phoneTitle: 'スマートフォン',
    laptopTitle: 'もう一台の薄型ノート',
    fileWaiting: '待機中',
    indexLabel: 'ローカル索引復元',
    waitingLabel: 'データの到着を待機',
    rebuildingLabel: '端末内で復元中',
    rebuiltLabel: '同期と索引復元が完了',
    channels: {
      official: {
        tabLabel: '白守公式クラウド · E2EE 暗号化',
        status: {
          idle: '暗号化同期の準備完了',
          uploading: '端末内で AES-256-GCM 暗号化送信',
          fanout: '暗号文を各端末へ配信中',
          rebuilding: '復号して各端末で索引を復元',
          done: 'E2EE 暗号化同期が完了',
        },
        fileSentTag: '暗号化済み',
        hubTitle: '白守公式クラウド',
        hubSub: '公式リレー · 履歴タイムマシン付き',
        hubBadge: 'AES-256-GCM の暗号文のみ通過',
        deviceSub: '暗号文を受信 · 端末内で復号復元',
        fileArrivedTag: '復号済み',
        summary: [
          '日記 · 画像 · グラフデータを同期',
          'ローカルベクトル索引は各端末で自動復元',
          'ゼロ知識クラウド · 履歴復元対応',
        ],
      },
      selfhosted: {
        tabLabel: '自前 S3 · WebDAV プライベート直結',
        status: {
          idle: '直接同期の準備完了',
          uploading: 'HTTPS で非公開ストレージへ直接送信',
          fanout: '各端末が記憶データを差分取得',
          rebuilding: '各端末内で索引を復元',
          done: 'プライベート直結同期が完了',
        },
        fileSentTag: '送信済み',
        hubTitle: '自前 S3 / WebDAV',
        hubSub: 'あなたの非公開バケット / NAS',
        hubBadge: 'HTTPS 直接同期 · わかりやすいフォルダ構成',
        deviceSub: '差分取得 · 端末内で索引復元',
        fileArrivedTag: '同期済み',
        summary: [
          '日記 · 画像 · グラフを差分直結同期',
          'ローカルベクトル索引は各端末で自動復元',
          '自分の保管庫で完全管理 · 永久無料',
        ],
      },
    },
  },
};

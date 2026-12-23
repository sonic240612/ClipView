<div align="center">

<img src="icons/icon128.png" alt="ClipView Icon" width="88" />

# ClipView

**웹 영상 크롭 & 멀티탭 통합 PiP(Picture-in-Picture) 뷰어**

![Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4?logo=googlechrome&logoColor=white)
![Vanilla JS](https://img.shields.io/badge/JavaScript-Vanilla%20ES2020+-F7DF1E?logo=javascript&logoColor=black)
![Local Only](https://img.shields.io/badge/Privacy-100%25%20Local-10B981)
![Version](https://img.shields.io/badge/Version-1.0.0-6366F1)

**한국어** · [English](README.en.md) · [개인정보처리방침](PRIVACY.md)

</div>

---

## 소개

**ClipView**는 유튜브(YouTube), 치지직(Chzzk), 트위치(Twitch) 등 웹사이트에서 영상이나 라이브 스트리밍을 시청할 때 원하는 영역만 잘라서 플레이어에 꽉 차게 보거나, **서로 다른 탭에서 크롭한 여러 영역**을 하나의 항상 위 **PiP(Picture-in-Picture)** 창으로 합쳐 실시간 시청할 수 있는 Chrome 확장 프로그램(Manifest V3)입니다.

- 별도의 빌드 도구나 외부 서버 없이 순수 JavaScript와 브라우저 내장 API(`Document Picture-in-Picture`, 로컬 `WebRTC`)만으로 동작합니다.
- 모든 설정·크롭 좌표·프리셋은 브라우저 로컬 저장소에만 보관되며 외부로 전송되지 않습니다.

## 주요 기능

- **단축키 기반 즉시 영상 선택** (기본: `Alt+Shift+C`)
  - 투명 컨트롤 오버레이나 Shadow DOM 내부의 `<video>` 요소도 정확하게 감지
  - 확장 프로그램 설정에서 원하는 키 조합으로 자유롭게 변경 가능
- **플레이어 내부 확대 시청 (기본 모드)**
  - 기존 플레이어 위치를 유지하며 크롭 영역만 확대 출력 (유튜브·치지직·트위치 기본 플레이어 UI 유지)
  - 0px 래퍼 컨테이너 및 스태킹 컨텍스트 자동 대응
  - 팝업에서 `전체 맞춤` / `꽉 채우기`, 멀티 크롭 포커스 전환, 영역 편집, 사이트별 프리셋 저장 지원
- **드래그 크롭 & 멀티 크롭 에디터**
  - 마우스 드래그로 영역 생성 및 8방향 핸들로 미세 크기 조절
  - 단일 영상에서 여러 영역 동시 크롭 지원
  - 영역별 이름, 비율(`자유 / 16:9 / 9:16 / 4:3 / 1:1`), 모양(`직사각형 / 둥근 사각 / 원형·타원`) 설정
  - 이동 가능한 도구 모음 및 실시간 픽셀 크기/썸네일 미리보기
- **멀티탭 PiP 레이아웃 스튜디오**
  - 여러 탭에서 크롭한 영상을 한곳에 모아 실제 픽셀 비율 기준으로 배치·크기·둥글기·레이어 순서(z-index) 편집
  - 자동 배치 프리셋 지원: `나란히` · `위아래` · `그리드` · `메인+서브`
  - 자석 스냅, 캔버스 비율 프리셋(`16:9 / 9:16 / 4:3 / 1:1 / 21:9 / 사용자 지정`), 배경색 커스터마이징
  - 실제 크롭 없이도 배치를 미리 체험할 수 있는 **멀티탭 합방 배치 체험하기** 데모 제공
- **통합 멀티 PiP 뷰어**
  - `Document Picture-in-Picture` + 로컬 전용 `WebRTC`(`iceServers: []`)로 여러 탭의 영상을 하나의 항상 위 창에 합성 출력
  - PiP 창 내부에서 바로 배치 이동/크기 조절, 탭별 음소거 제어 지원
  - `Document PiP` 미지원/iframe 환경에서는 캔버스 `captureStream` 기반 기본 Video PiP로 자동 폴백
- **사이트별 / 멀티탭 프리셋 저장**
  - URL(유튜브는 `v` 파라미터 기준)별로 크롭 영역과 PiP 레이아웃 저장 및 자동 불러오기 지원

## 설치 방법 (개발자 모드)

1. 저장소를 클론하거나 ZIP으로 다운로드해 압축을 풉니다.
   ```bash
   git clone https://github.com/sonic240612/ClipView.git
   ```
2. Chrome 주소창에 `chrome://extensions`를 입력해 이동합니다.
3. 우측 상단의 **개발자 모드** 스위치를 켭니다.
4. **압축해제된 확장 프로그램을 로드합니다**를 클릭하고 클론한 `ClipView` 폴더를 선택합니다.

## 사용 방법

1. 유튜브·치지직·트위치 등 영상 페이지에서 **`Alt+Shift+C`** 를 누르거나 확장 프로그램 팝업의 **영상 선택 & 크롭 시작**을 클릭합니다.
2. 강조 표시된 영상을 클릭한 뒤 원하는 영역을 드래그하여 크롭 박스를 지정합니다.
3. 도구 모음에서 **적용하기**(플레이어 내부 확대) 또는 **PiP 띄우기**를 선택합니다.
4. 여러 탭에서 동일하게 영상을 크롭한 뒤, 확장 프로그램 아이콘 → **설정 · PiP 레이아웃 스튜디오**에서 원하는 대로 배치하고 **통합 PiP 창 띄우기**를 누릅니다.

## 기본 단축키

| 단축키 | 동작 |
| :--- | :--- |
| `Alt+Shift+C` | 영상 선택 및 크롭 모드 시작 |
| `Alt+Shift+P` | PiP 창 열기 / 닫기 |
| `Alt+Shift+R` | 크롭 해제 (원본 플레이어 복귀) |

> 확장 프로그램 아이콘 → **설정 · PiP 레이아웃 스튜디오** → **단축키 & 일반 설정** 탭에서 모든 단축키를 변경할 수 있습니다. 브라우저 전역 단축키는 `chrome://extensions/shortcuts`에서 변경할 수 있습니다.

## 아키텍처

단방향 계층 의존성(Layer 0 → Layer 4)을 유지하도록 데이터, 순수 도메인 로직, 공용 인프라, 콘텐츠 스크립트, 확장 페이지 UI를 분리했습니다.

```mermaid
flowchart TD
  L0["Layer 0: shared/constants.js<br/>(설정·매직넘버·메시지 타입·타입 정의)"]
  L1["Layer 1: Pure Domain<br/>utils.js · geometry.js · layout-engine.js"]
  L2["Layer 2: Shared Infra<br/>canvas-compositor.js · pip-window-shell.js"]
  L3["Layer 3: Content Script<br/>picker · crop-math · crop-editor · renderer<br/>rtc-sender · pip-manager · content"]
  L4["Layer 4: Extension Pages & Worker<br/>background.js · popup/ · options/"]

  L1 --> L0
  L2 --> L1
  L3 --> L2
  L4 --> L2
  L4 --> L1
```

### 디렉터리 구조

```text
ClipView/
├── manifest.json                 # Chrome MV3 매니페스트
├── background.js                 # 서비스 워커 (온디맨드 주입, 세션 직렬화, WebRTC 시그널링 중계)
├── README.md                     # 한국어 문서 (기본)
├── README.en.md                  # 영어 문서
├── PRIVACY.md                    # 개인정보처리방침 (한/영)
├── shared/
│   ├── constants.js              # Layer 0: 상수, 기본값, 매직 넘버, 메시지 타입, JSDoc 타입
│   ├── utils.js                  # Layer 1: 공용 유틸리티 (단축키, 이스케이프, 스트림 캡처 등)
│   ├── geometry.js               # Layer 1: 비율 맞춤, 도형 클리핑, 스냅, 8방향 리사이즈 수학
│   ├── layout-engine.js          # Layer 1: 멀티탭 자동 배치, 레이아웃 동기화, 세션 불변 헬퍼
│   ├── canvas-compositor.js      # Layer 2: 단일/멀티 크롭 2D 캔버스 합성 & 썸네일 캡처
│   └── pip-window-shell.js       # Layer 2: 공용 Document PiP 창 셸 (HUD, 오버레이 편집)
├── content/
│   ├── content.css               # 피커/에디터/컨트롤 필 스타일
│   ├── picker.js                 # Shadow DOM 포함 비디오 탐색 및 선택 오버레이
│   ├── crop-math.js              # 크롭 에디터 좌표·툴바 위치 계산
│   ├── crop-editor.js            # 드래그 크롭 & 멀티 크롭 편집 UI
│   ├── renderer.js               # 플레이어 내부 캔버스 렌더러 & 선택형 컨트롤 필
│   ├── rtc-sender.js             # 로컬 WebRTC 영상 스트림 송신기 (캔버스 폴백 포함)
│   ├── pip-manager.js            # 단일 탭 PiP 매니저 (Document PiP / Video PiP 폴백)
│   └── content.js                # 콘텐츠 스크립트 오케스트레이터
├── popup/
│   ├── popup.html / popup.css / popup.js
└── options/
    ├── options.html / options.css
    ├── demo-data.js              # 스튜디오 미리보기용 데모 데이터
    ├── studio-store.js           # 데이터 격리 저장소 & 오래된 탭 세션 정리
    ├── unified-pip.js            # 멀티탭 통합 PiP & WebRTC 수신기
    ├── studio-view.js            # 스튜디오 사이드바 & 스테이지 드래그/리사이즈 UI
    ├── settings-view.js          # 단축키 & 일반 설정 탭 UI
    ├── presets-view.js           # 저장된 사이트 프리셋 탭 UI
    └── options.js                # 옵션 페이지 진입점 코디네이터
```

## 권한 및 개인정보 보호

- **`<all_urls>` 콘텐츠 스크립트**: 사용자가 단축키(`Alt+Shift+C` 등)를 눌렀을 때 팝업을 먼저 열지 않고도 현재 시청 중인 영상 사이트의 `<video>` 요소를 즉시 감지·크롭하기 위해 사용됩니다. 브라우징 기록이나 입력 데이터는 수집·전송하지 않습니다.
- **`activeTab` / `scripting`**: 확장 프로그램 설치·업데이트 직후 새로고침되지 않은 기존 탭에 스크립트를 보충 주입할 때만 사용됩니다.
- **`storage`**: 단축키, 일반 설정, 임시 활성 크롭 세션(`tabSessions`), 저장된 프리셋을 로컬에 보관합니다.
- **로컬 전용 WebRTC**: 멀티탭 통합 PiP의 `RTCPeerConnection`은 외부 STUN/TURN 서버 없이(`iceServers: []`) 브라우저 내부 탭 간 스트림 전달에만 사용됩니다.

자세한 내용은 [PRIVACY.md](PRIVACY.md)를 참고하세요.

## 요구 사항

- Google Chrome 또는 Chromium 기반 브라우저 (`Document Picture-in-Picture` API 권장)
- 별도의 npm 패키지 설치나 빌드 과정이 필요 없습니다.

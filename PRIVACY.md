# ClipView 개인정보처리방침 (Privacy Policy)

최종 업데이트: 2026-11-30

**ClipView - 웹 영상 크롭 & 멀티 PiP 뷰어**(이하 "ClipView")는 사용자의 개인정보를 존중하며, 모든 데이터를 사용자의 브라우저 내부에서만 처리합니다.

## 1. 수집 및 저장하는 데이터
ClipView는 확장 프로그램의 핵심 기능(영상 크롭, PiP 레이아웃 배치, 사이트별 프리셋 저장)을 제공하기 위해 아래 정보를 **사용자의 로컬 브라우저 저장소(`chrome.storage.local` 및 `chrome.storage.sync`)에만** 저장합니다.

- **단축키 및 표시 설정 (`chrome.storage.sync`)**: 사용자가 지정한 단축키 조합, 기본 화면 맞춤 방식(`contain`/`cover`), 보조 버튼 표시 여부 등
- **활성 크롭 세션 및 레이아웃 (`chrome.storage.local`)**: 현재 크롭 중인 탭의 페이지 URL·제목, 영상 해상도, 사용자가 지정한 크롭 좌표/모양/미리보기 썸네일, PiP 레이아웃 배치 정보 (탭을 닫거나 새로고침하면 자동 삭제됩니다)
- **사용자 저장 프리셋 (`chrome.storage.local`)**: 사용자가 직접 "이 사이트에 저장"을 클릭한 URL 및 크롭 설정

## 2. 외부 전송 및 제3자 공유 여부
- ClipView는 **어떠한 외부 서버로도 데이터를 전송하지 않습니다.**
- 멀티탭 통합 PiP 기능에 사용되는 `RTCPeerConnection`은 외부 STUN/TURN 서버 없이(`iceServers: []`) 사용자 PC의 브라우저 내부 탭 간 로컬 영상 스트림 전달에만 사용됩니다.
- 광고, 분석(Analytics), 추적(Tracking) 스크립트를 포함하지 않으며, 데이터를 제3자에게 판매·공유·제공하지 않습니다.

## 3. 권한 사용 안내
- `<all_urls>` 콘텐츠 스크립트: 사용자가 설정한 단축키(`Alt+Shift+C` 등)를 눌렀을 때 별도 팝업 클릭 없이도 현재 시청 중인 웹사이트의 `<video>` 요소를 즉시 감지·크롭하기 위해 사용됩니다. 사용자의 입력이나 브라우징 기록을 수집·전송하지 않습니다.
- `activeTab` 및 `scripting`: 확장 프로그램 재설치·업데이트 직후 아직 새로고침되지 않은 기존 탭에서 팝업/단축키를 실행할 때 스크립트를 보충 주입하기 위해 사용됩니다.
- `storage`: 사용자 설정, 크롭 레이아웃 및 저장된 사이트 프리셋을 브라우저에 보관하기 위해 사용됩니다.

## 4. 데이터 삭제 방법
- 저장된 사이트 프리셋은 확장 프로그램 설정의 **저장된 사이트 프리셋** 탭에서 개별 삭제할 수 있습니다.
- 확장 프로그램을 삭제하거나 브라우저의 확장 프로그램 데이터를 지우면 저장된 모든 로컬 데이터가 즉시 삭제됩니다.

## 5. 문의
- GitHub 저장소: https://github.com/sonic240612/ClipView

---

# Privacy Policy (English)

Last updated: 2026-11-30

**ClipView** processes all data strictly locally within your browser and does not transmit any personal or browsing data to external servers.

- **Data Stored Locally**: User preferences (`chrome.storage.sync`), temporary active crop sessions (page URL/title, crop coordinates, optional frame thumbnail, PiP layout in `chrome.storage.local`, automatically cleared when tabs are closed or refreshed), and user-saved site presets (`chrome.storage.local`).
- **No External Servers / No Tracking**: ClipView makes zero external network requests, uses no analytics or ads, and never sells or shares data with third parties. Cross-tab PiP streaming uses local-only `RTCPeerConnection` (`iceServers: []`) inside the browser.
- **Permissions**: `<all_urls>` content script is used solely so user-configured keyboard shortcuts can detect and crop `<video>` elements immediately on any video site without collecting or transmitting page data. `activeTab` and `scripting` are used as fallback injection for tabs opened prior to installation/reload, and `storage` saves local settings and presets.
- **Contact**: https://github.com/sonic240612/ClipView

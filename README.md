# AEDI-SIMULATOR

[AEDI-A Revenue Scanner 데모 열기](https://piclick9.github.io/AEDI-SIMULATOR/)

태블릿의 가로와 세로 화면을 우선하는 웹 데모입니다. 새 화면과 기능을 추가할 때도 두 방향과 분할 화면에서 배치와 터치 동작을 확인합니다.

## GitHub Pages

매체 주소를 입력하거나 **Try an example website**로 nytimes.com을 조회합니다. **View articles**를 누르면 왼쪽에 **Original** 원본 기사, 오른쪽에 **AI Edge** 광고가 적용된 같은 기사가 나란히 표시됩니다. 화살표를 누르면 두 칸의 기사가 함께 바뀝니다. **Jump to image**로 두 칸의 대표 이미지로 이동할 수 있습니다.

`main`에 푸시하면 GitHub Actions가 HTML, CSS, JavaScript, 정적 리소스만 GitHub Pages에 배포합니다. 기사 조회와 보고서 이메일 발송은 GitHub Pages에서 동작합니다. 미등록 매체의 실시간 HTML 분석에는 별도 Python 서버가 필요합니다.

## 보고서 이메일

- **Generate revenue report**에서 이름, 업무 이메일, 회사명을 입력합니다. **Email my report**를 누르면 현재 수익 계산값을 담은 A4 한 페이지 PDF를 생성하고 [이메일 API](https://scan-api.aedi.ai/docs#/default/send_email_api_emails_post)에 발송을 요청합니다. 완료 창에서 수신 주소를 확인하고 **Close**를 누르면 결과 화면으로 돌아갑니다.
- GitHub Pages에서는 브라우저가 `POST https://scan-api.aedi.ai/api/emails`로 `multipart/form-data`를 전송합니다. 필드는 `full_name`, `business_email`, `company`, `pdf`이며 첨부 한도는 7MB입니다. PDF 생성 모듈과 [pdf-lib 1.17.1](https://github.com/Hopding/pdf-lib) 배포본은 첫 발송 시 사이트에서 불러옵니다. 라이선스는 `assets/pdf-lib-LICENSE.txt`에 있습니다.
- API가 성공 상태와 `message_id`를 반환한 경우에만 완료 창을 표시합니다. 발송 여부를 확인할 수 없으면 받은편지함을 확인한 뒤 재시도하세요. 자동 재전송은 하지 않습니다.
- 로컬 Python 서버에서는 같은 출처의 `POST /api/emails`가 입력값을 받아 ReportLab으로 직접 PDF를 생성하고 같은 API로 전송합니다. ReportLab이 없거나 파일을 직접 열었을 때는 브라우저 인쇄로 PDF를 저장합니다.

## 매체 기사 API

- [AEDI 매체 기사 조회](https://scan-api.aedi.ai/docs#/default/get_publisher_articles_api_publishers_get)에 `GET /api/publishers?pub=nytimes.com` 형식으로 요청합니다. 프로토콜, 앞의 `www.`, 경로, 쿼리, 해시를 제외한 도메인만 전달합니다. 특정 기사 주소를 입력해도 해당 매체의 저장된 기사 목록을 받습니다.
- GitHub Pages에서는 브라우저가 직접 요청합니다. 로컬 서버에서는 같은 출처의 `/api/publishers`가 지정된 API로 요청을 중계합니다. 현재 문서에는 인증 키가 없습니다. 추후 고정 IP나 비밀 키가 필요하면 서버에서만 처리해야 합니다.
- 각 기사의 `original`과 `edge` URL만 사용합니다. 각 iframe에서는 팝업과 상위 창 이동을 차단합니다. 외부 AEDI SDK가 다른 도메인의 `top.location.href`를 읽으면 브라우저가 차단해 오른쪽 AI Edge에 상품 없이 기사만 보일 수 있습니다. 이 경우 SDK에서 현재 프레임의 `window.location.href`로 대체하는 처리가 필요합니다.
- `monthly_page_view`는 매체 기준입니다. 여러 기사에 반복되어도 합산하지 않습니다. 첫 번째 유효한 정수를 사용하고 0도 유지합니다. 값이 없거나 `null`이면 5,000,000으로 시작합니다. 큰 매체의 조회수가 잘리지 않도록 슬라이더 상한을 늘립니다.
- 등록된 매체의 기사 수는 기사 탐색 영역에서 확인할 수 있습니다. PDF에는 기사 수와 원본 및 AI Edge를 합친 전체 미리보기 수가 포함됩니다. 공개 데모에서 미등록 매체나 API 오류가 발생하면 사유를 알리고, 사용자가 **Continue with sample data**를 누르면 예시 데이터로 전환합니다.

## 로컬 실행

- **태블릿**에서는 PC와 같은 신뢰할 수 있는 사설 네트워크에 연결합니다. Windows PC에서 `start-tablet.cmd`를 실행하고 창의 `Tablet` 옆 주소를 태블릿 브라우저에서 엽니다. 주소는 네트워크에 따라 달라집니다. 테스트가 끝나면 창에서 Ctrl+C를 누릅니다.
- **PC**에서는 이 폴더에서 `python -B server.py`를 실행하고 [로컬 화면](http://127.0.0.1:8080/)을 엽니다. 다른 포트가 필요하면 `--port 8081`을 추가합니다.
- **파일 미리보기**는 `index.html`을 직접 열고 **Try an example website**를 누릅니다. 이 모드에서는 예시 데이터와 브라우저의 PDF 인쇄 기능을 사용합니다. 실제 URL 조회에는 서버가 필요합니다.

서버는 Python 3.10 이상에서 동작합니다. 직접 PDF 다운로드와 이메일에는 ReportLab이 필요합니다. 설치 명령은 `python -m pip install reportlab`입니다. Windows에서는 맑은 고딕을 PDF에 포함해 한글 이름과 회사명을 지원합니다.

## 화면과 계산

- 첫 화면의 휴대폰은 [AISUM](https://aisum.com/ko)의 원본 영상을 무음으로 반복합니다. 탭하면 정지하거나 재생합니다.
- 로컬 서버에서는 저장된 기사가 없을 때 입력한 공개 URL 한 곳의 정적 HTML을 읽고 고정 광고 예시를 보여줍니다. 스크립트 실행이나 로그인은 지원하지 않습니다. 중복과 숨김 이미지, 2픽셀 이하 이미지를 제외합니다. 크기가 명시된 경우 가로 300 또는 세로 160픽셀 미만인 이미지와 로고·아이콘 등은 적합 후보에서 제외합니다. 이미지 수는 실제 광고 적합성의 근사치입니다.
- 월 노출 수는 월 조회 수 × 적합 조회 비율 × 광고 채움률입니다. 월 수익은 월 노출 수 × 순 CPM ÷ 1,000이며 연 수익은 월 수익 × 12입니다. **Reset assumptions**를 누르면 현재 매체의 월 조회 수와 기본값인 순 CPM $3.00, 적합 조회 비율 60%, 광고 채움률 70%로 돌아갑니다.
- 로컬에서 기존 SMTP 발송을 사용하려면 `AEDI_SMTP_HOST`, `AEDI_SMTP_USER`, `AEDI_SMTP_PASSWORD`, `AEDI_SMTP_FROM`을 모두 설정합니다. 이 경우 기존 SMTP 경로로만 발송합니다. SSL 기본 포트는 465이며 `AEDI_SMTP_PORT`로 변경할 수 있습니다. 로컬 테스트 서버도 실제 메일을 보내므로 신뢰하는 기기와 테스트용 수신 주소를 사용하세요.

## 반응형 점검 기준

가로 1024×768과 1180×820, 세로 768×1024와 820×1180, 분할 화면을 확인합니다. 태블릿에서는 가로와 세로 모두 영상을 오른쪽에 둡니다. 가로에서는 왼쪽에 입력창을 배치하고, 세로에서는 입력창 아래에 기능 설명을 왼쪽, 영상을 오른쪽에 배치합니다. 터치 기기의 조작 영역은 44px 이상으로 유지합니다. 회전 후에도 입력한 값과 스캔 결과가 유지되어야 합니다. 보고서 창은 화면 키보드가 열려도 내부 스크롤로 제출 버튼에 접근할 수 있어야 합니다.

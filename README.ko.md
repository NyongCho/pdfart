<div align="center">

[![Language](https://img.shields.io/badge/lang-English-blue.svg)](./README.md)
[![Language](https://img.shields.io/badge/언어-한국어-red.svg)](./README.ko.md)

# 🛡️ Pdfart (Private PDF Tool)

> **"Your files never leave your browser."**
>
> **Pdfart**는 서버로 파일을 전송하지 않고, 사용자의 브라우저(Client-side) 내에서 100% 안전하게 작동하는 PDF 편집 도구입니다.

![License](https://img.shields.io/badge/license-MIT-blue.svg)
![React](https://img.shields.io/badge/react-%2320232a.svg?style=flat&logo=react&logoColor=%2361DAFB)
![Vite](https://img.shields.io/badge/vite-%23646CFF.svg?style=flat&logo=vite&logoColor=white)
![TailwindCSS](https://img.shields.io/badge/tailwindcss-%2338B2AC.svg?style=flat&logo=tailwind-css&logoColor=white)

</div>

---

## 📸 Preview

![Pdfart 기본 화면](./screenshot.png)

## ✨ 주요 기능 (Key Features)

탭을 선택한 뒤 주소창의 링크를 복사하면 같은 작업 화면을 공유할 수 있습니다. [PDF 병합](https://pdfart.vercel.app/?tab=merge) · [페이지 추출](https://pdfart.vercel.app/?tab=split) · [비밀번호 해제](https://pdfart.vercel.app/?tab=unlock) · [이미지 → PDF](https://pdfart.vercel.app/?tab=images)

### 1. 🔒 철통 보안 (Privacy First)
- **Serverless:** 백엔드 서버가 없습니다. 모든 연산은 사용자의 PC 메모리에서 WebAssembly와 JavaScript로 처리됩니다.
- **No Uploads:** 민감한 개인정보(여권, 계약서 등)가 외부로 유출될 걱정이 없습니다.

### 2. 📑 PDF 병합 (Merge)
- **드래그 앤 드롭:** 여러 개의 PDF 파일을 손쉽게 추가할 수 있습니다.
- **순서 변경:** 마우스로 파일 목록을 드래그하여 병합 순서를 직관적으로 바꿀 수 있습니다.
- 우측 미리보기에서 표지를 누르면 해당 파일의 첫 페이지를 크게 볼 수 있습니다.

### 3. ✂️ 페이지 추출 (Split)

- 입력칸 한 줄이 PDF 한 개가 됩니다. `1-3, 5-10`처럼 범위를 입력하거나 미리보기에서 페이지를 클릭하면 현재 편집 중인 파일에 추가됩니다.
- 페이지 모서리의 돋보기를 누르면 범위를 바꾸지 않고 내용을 크게 볼 수 있습니다. Esc 키나 닫기 버튼으로 돌아오세요.
- `+ 파일 추가`를 누르거나 `|`를 입력해 다음 파일을 만드세요. `1-3, 5-10 | 1-3, 11-13`을 붙여넣으면 첫 PDF는 9쪽, 둘째 PDF는 6쪽이며 1~3쪽은 양쪽에 포함됩니다.
- 결과가 한 개면 PDF로, 두 개 이상이면 입력 순서대로 번호를 붙인 PDF들을 ZIP 하나로 내려받습니다. 미리보기 안에서 마지막 쪽까지 스크롤하거나 쪽 번호를 입력해 바로 이동할 수 있습니다. 화면 근처의 썸네일만 불러옵니다.

### 4. 🔓 알고 있는 PDF 비밀번호 해제
- 암호화된 PDF 한 개와 사용자가 알고 있는 열기 비밀번호를 입력하면 암호 없는
  사본을 내려받습니다. 원본은 변경하지 않습니다.
- 파일과 비밀번호는 브라우저 메모리에서만 다루며 URL, 브라우저 저장소,
  분석 이벤트, 서버 요청에 넣지 않습니다.
- 50 MiB, 동시 작업 1개, 엔진 로드를 포함한 전체 60초 제한이 있습니다.
  서명 문서는 사본 작성으로 전자서명이 무효화될 수 있습니다. 비밀번호 찾기나
  악성 PDF 정화 기능이 아니며, 비정상적으로 압축된 입력은 기기 메모리를
  소진할 수 있습니다.
- 검증 범위는 [엔진/보안 기록](./docs/pdf-unlock-security.md)의 데스크톱 Chrome
  및 암호화 fixture 표이며 모든 브라우저를 보장하지 않습니다.

### 5. 이미지 → PDF

JPEG, PNG, WebP, HEIC/HEIF 사진을 추가할 수 있습니다. 이미지를 누르면 크게 볼 수 있고, 드래그하거나 앞·뒤 이동 버튼을 누르면 순서가 바뀝니다. 각 사진의 원래 비율을 유지한 PDF 한 개를 미리보기 순서대로 내려받습니다.

썸네일 아래에서 각 이미지의 작업용 이름을 편집할 수 있습니다. **번호로 이름 변경**을 누르면 현재 순서대로 1부터 번호를 매깁니다. **이름순 정렬**은 이름에 들어 있는 숫자를 고려해 `사진 1`, `사진 2`, `사진 10` 순으로 배열합니다.

HEIC/HEIF 파일은 브라우저에서 대표 사진 한 장을 읽습니다. 메모리 사용량을 고려해 사진 한 장당 최대 6,400만 화소를 지원합니다.

네 탭 모두 다운로드 전에 **저장 파일명**을 지정할 수 있습니다. 비워 두면 기본 이름을 사용합니다. 여러 PDF를 추출할 때 `회의자료`를 입력하면 `회의자료.zip` 안에 `회의자료-01.pdf`, `회의자료-02.pdf` 순으로 저장합니다.

### 6. 🚀 최신 웹 기술
- **Fast:** React + Vite 기반의 즉각적인 반응 속도.
- **Clean UI:** Tailwind CSS를 활용한 모던하고 직관적인 디자인.

---

## 🛠️ 기술 스택 (Tech Stack)

이 프로젝트는 다음의 오픈소스 라이브러리들을 사용하여 제작되었습니다.

- **Frontend Framework:** [React](https://react.dev/) + [Vite](https://vitejs.dev/)
- **Styling:** [Tailwind CSS](https://tailwindcss.com/)
- **PDF Core Logic:** [pdf-lib](https://pdf-lib.js.org/) (PDF 생성 및 수정)
- **PDF Rendering:** [pdfjs-dist](https://github.com/mozilla/pdf.js) (미리보기 이미지 생성)
- **PDF Unlocking:** 앱 소유 Worker에서 exact pin된 `@wasm-zoo/qpdf@0.1.1`
  raw asset(QPDF 12.4.2)을 사용합니다. [고지와 보안 한계](./docs/pdf-unlock-security.md).
- **Icons:** [Lucide React](https://lucide.dev/)
- **Drag & Drop:** Native HTML5 Drag and Drop API

---

## 🚀 설치 및 실행 방법 (Getting Started)

CI 환경과 동일하게 Node.js 24를 사용하세요.

Tailwind CSS 4가 생성한 CSS의 최소 요구 버전은 Safari 16.4+, Chrome 111+,
Firefox 128+입니다. 이는 앱 전체의 검증된 브라우저 지원 범위를 의미하지 않습니다.

```bash
# 1. 저장소 복제 (Clone)
git clone https://github.com/NyongCho/pdfart.git
cd pdfart

# 2. 패키지 설치
npm install

# 3. 개발 서버 실행
npm run dev
```

## 검증 및 CI

```bash
npm ci
npm run lint
npm test
npm run build
npm run verify:engine
```

GitHub Actions가 PR과 `main`과 `dev` push에서 위 검증을 실행합니다.
기존 Vercel 배포는 변경하지 않으며, 이 워크플로만으로 배포 차단이나
PR 필수 검사 설정이 적용되지는 않습니다.

테스트는 Node 내장 테스트 러너와 메모리에서 생성한 실제 PDF를 사용합니다.
병합 순서, 페이지 추출, 중복 선택, 잘못된 입력 및 큰 페이지 범위를 검증합니다.
페이지는 십진 정수로 지정하며, 중복을 제거하고 원본 문서 순서로 정렬합니다.
범위는 실제 페이지 안으로 제한하고 잘못된 토큰은 무시합니다.
유효한 페이지가 하나도 없으면 오류를 반환합니다.

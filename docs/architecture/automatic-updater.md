# RisuBard 자동 업데이터

## 개요

2026-08-19부터 RisuBard 공개판의 자동 업데이터는 이전 공개판의 업데이트 워커가 아니라 `rpaddict/RisuBard`의 GitHub Releases를 직접 확인한다.

- 릴리즈 확인 API: `https://api.github.com/repos/rpaddict/RisuBard/releases/latest`
- 릴리즈 다운로드 저장소: `https://github.com/rpaddict/RisuBard`
- 적용 대상: `RisuBard-public`
- 비공개 소설가 모드 저장소인 `RisuBard-private`에는 이 작업을 적용하지 않았다.

## 변경 이유

기존 서버는 이전 업데이트 워커의 응답을 사용했고, 휴대용 업데이트 스크립트도 이전 저장소의 릴리즈를 조회했다. 이 상태에서는 RisuBard가 자체 릴리즈를 발행해도 사용자에게 업데이트가 표시되거나 자동 설치되지 않는다.

이번 변경으로 웹 UI의 업데이트 확인, 포터블 셀프 업데이트, 독립 실행형 업데이트 스크립트가 모두 `rpaddict/RisuBard`를 기준으로 동작한다.

## 동작 과정

1. 클라이언트가 서버의 `GET /api/update-check`를 호출한다.
2. 서버가 `rpaddict/RisuBard`의 최신 공개 릴리즈를 GitHub API로 조회한다.
3. 릴리즈 태그의 앞에 붙은 `v`를 제거하고 현재 `package.json` 버전과 비교한다.
4. 최신 릴리즈가 더 높은 버전이면 선택 업데이트로 응답한다.
5. 포터블 배포판은 플랫폼에 맞는 릴리즈 파일이 있으면 `POST /api/self-update`로 다운로드하고 교체한다.
6. 릴리즈 빌드가 생성하는 포터블 `update.bat`과 `update.sh`는 독립 업데이터를 실행해 같은 저장소의 최신 릴리즈 파일을 사용한다.
7. 저장소 루트의 소스 빌드용 `update.sh`도 같은 저장소의 최신 태그 소스를 받아 다시 빌드한다.

Windows의 독립 `update.bat`은 파일 교체 전에 같은 포터블 폴더의 `node.exe`와 `cloudflared.exe`가 실행 중인지 확인한다. 실행 중이면 설치 파일을 변경하지 않고 종료하며, 후처리 중 실행 파일 복사가 실패한 경우에는 `.update-tmp/backup`을 즉시 복원한다. 롤백을 수행하는 동안 실행 중인 `update.bat` 자체는 덮어쓰지 않는다.

GitHub가 `404`를 반환하는 경우는 공개 릴리즈가 없는 상태로 간주한다. 이때 서버는 실패 팝업을 표시하지 않고 “업데이트 없음”으로 응답한다.

## 릴리즈 요구사항

자동 업데이트에 노출하려면 릴리즈가 다음 조건을 만족해야 한다.

- 태그는 `vX.Y.Z` 형식을 사용한다. 예: `v0.1.1`
- 릴리즈는 초안이 아닌 공개 발행 상태여야 한다.
- 사전 릴리즈가 아닌 일반 릴리즈여야 `releases/latest`에서 조회된다.
- `package.json`의 현재 버전보다 태그 버전이 높아야 한다.
- 포터블 자동 설치에는 실행 환경과 일치하는 릴리즈 파일이 필요하다.

현재 `.github/workflows/release.yml`은 `workflow_dispatch`에서 배포할 버전을 입력받는다. 입력 버전이 `package.json` 및 `patchnote/X.Y.Z.md`와 일치하는지 먼저 검사하고 전체 검증과 네 플랫폼 패키징을 수행한다. 이 프로젝트는 `prepare_only=true`로 패키지만 준비한 뒤, 아래 지정 계정 절차로 태그와 초안을 생성하고 공개한다. 초안을 공개해야 사용자 앱이 새 버전을 발견한다.

포터블에 포함하는 Cloudflared 버전은 릴리즈 워크플로에 고정한다. 일반 앱 릴리즈마다 외부의 `latest`가 달라져 Windows 실행 파일 교체가 불필요하게 발생하지 않도록 하며, 버전 갱신은 명시적인 릴리즈 변경으로 수행한다.

릴리즈 준비 커밋을 `main`에 푸시한 뒤 다음 명령으로 워크플로를 시작한다. 전체 검증은 태그 생성 전에 CI에서 한 번만 실행하므로 릴리즈를 위해 로컬에서 같은 전체 명령을 다시 실행하지 않는다. CI가 실패하면 태그와 초안은 만들어지지 않는다.

```powershell
gh workflow run release.yml --ref main -f version=X.Y.Z -f prepare_only=true
```

실행이 끝나면 해당 워크플로의 커밋, 초안 본문, 네 플랫폼 아티팩트와 해시를 확인한 뒤 공개한다. 코드 변경을 구현할 때 수행하는 검증은 이 릴리즈 절차와 별개이며 생략하지 않는다.

## 지정 계정으로 릴리스 게시

릴리스 작성자를 `rpaddict`로 유지하려면 `release.yml`을 `prepare_only=true`로 실행한다. 이 모드는 동일한 전체 검사와 네 플랫폼 패키징 및 압축 파일 기동 검증을 수행하지만, 자동 태그 생성과 릴리스 게시 및 Docker 실행 단계는 건너뛴다.

성공한 실행의 `headSha`를 확인하고 `portable-*` artifact를 내려받은 뒤, 검증한 커밋에 `vX.Y.Z` 태그를 만든다. 각 GitHub 쓰기 작업은 프로세스에 고정한 `rpaddict` 자격 증명으로 `gh api user --jq .login`을 확인한 뒤 수행한다. 태그 push는 기존 Docker 배포를 실행한다. 네 패키지를 첨부한 초안을 같은 계정으로 만들고 파일명, 크기, checksum과 작성자를 확인한 뒤 공개한다. 기존 `prepare_only=false` 경로의 자동 게시 작성자는 GitHub Actions 봇이므로 지정 계정 게시에는 사용하지 않는다.

## 포터블 파일명 규칙

포터블 파일명은 `RisuBard` 접두사를 사용한다.

| 실행 환경 | 예상 파일명 |
| --- | --- |
| Windows x64 | `RisuBard-vX.Y.Z-win-x64.zip` |
| Linux x64 | `RisuBard-vX.Y.Z-linux-x64.tar.gz` |
| Linux ARM64 | `RisuBard-vX.Y.Z-linux-arm64.tar.gz` |
| macOS ARM64 | `RisuBard-vX.Y.Z-macos-arm64.tar.gz` |

릴리즈 워크플로와 `getSelfUpdateAssetInfo()`도 같은 파일명 규칙을 사용한다.

## 배포 형태별 차이

### 설치 루트의 사용자 파일 보존 (0.9.41)

독립 포터블 업데이터와 Unix 앱 내부 업데이터는 새 배포에 포함된 최상위 항목만 교체한다. 설치 루트 전체를 임시 백업으로 옮긴 뒤 삭제하지 않는다. 새 배포에 없는 사용자 파일과 폴더는 그대로 두며, 보존 목록은 백업 단계와 설치 단계 모두에 적용해 배포에 포함된 기본 파일로 사용자 설정이나 백업을 덮어쓰지 않는다. Windows 앱 내부 업데이터도 기존의 staged 항목 기준 교체를 유지한다.

`server`, `dist`, `node_modules` 등 배포와 이름이 같은 프로그램 디렉터리는 전체 교체 대상이다. 그 내부에 임의로 추가한 자료까지 보존하는 계약은 아니다. 소스 설치용 `update.sh` 역시 새 소스에 없는 설치 루트 항목을 삭제하지 않는다.

첫 전환은 기존 설치의 업데이터가 수행하므로 수정된 릴리즈를 배포하는 것만으로 구버전 업데이터의 삭제 동작을 막을 수 없다. 기존 `scripts/updater.cjs`를 수정본으로 먼저 교체하거나 새 버전을 별도 폴더에 설치해야 한다.

### 포터블 웹 셀프 업데이트 경로 (Windows, macOS, Linux)

Windows, macOS, Linux 포터블 앱 내부 업데이트는 모두 `server/node/portable-update.cjs`의 트랜잭션 로직(`prepareStagingDirectory`, `installStaged`, `validatePackage`)을 공유한다.

- 공통 스테이징: 패키지를 검사(`server/node/server.cjs` 구문 검증과 의존성 로딩 검증 포함)한 뒤 설치 폴더와 같은 볼륨의 `.update-tmp/staged`에 심볼릭 링크를 유지한 채(`verbatimSymlinks: true`) 사전 복사하고 사용자 인증서를 이관한다.
- **Windows (`stagePortableUpdate`)**: 실행 중인 `bin/node.exe`와 DLL 락 때문에 설치 폴더 밖으로 복사한 Node와 `portable-update.cjs`가 기존 서버 PID 종료를 확인한 뒤 교체하고 새 서버 기동을 확인한다. 실행 중인 `RisuBard.exe`는 유지한다.
- **macOS / Linux (`applyUnixPortableUpdate` + `spawnUnixRestartFallback`)**: POSIX 파일시스템에서는 실행 중에도 원자적 `rename` 교체가 가능하므로, `systemd`(`KillMode=control-group`)나 `pm2` 같은 프로세스 매니저가 서버 종료 직후 자식 프로세스를 정리하거나 즉시 재시작해도 항상 새 버전이 뜨도록 **프로세스 종료 전에** `install-state.json` 저널 기반 교체, 설치 후 검증, `.installed-version` 확정, `.update-tmp` 동기 삭제까지 완료한다. 교체 실패 시에는 즉시 자동 롤백하고 클라이언트에 오류를 반환한다.
- Unix 재시작 폴백(`--restart-if-needed`): 서버 종료 후 짧은 유예 시간(3초) 뒤 대상 포트가 이미 사용 중(`EADDRINUSE`)이면 프로세스 매니저가 새 서버를 재시작한 것으로 간주하고 충돌 없이 종료하며, 포트가 비어 있을 때만 `RISUBARD_READY_FILE` 훅으로 새 서버를 detached 기동한 뒤 종료한다.
- 이전 구버전 Unix 셀프 업데이트에서 `.update-tmp` 정리가 중단되어 남긴 잔여 백업은, 현재 설치가 `.installed-version`과 `validatePackage()`로 정상 확정된 상태일 때만 덮어쓰기 복원 없이 안전하게 비운 뒤 새 스테이징을 진행한다.
- 클라이언트 재연결 폴링은 `GET /api/update-check?local=1` 경량 로컬 엔드포인트와 요청별 타임아웃을 사용해 GitHub API 한도 소진과 무한 대기를 막고, `bootId` 변화와 버전 불일치로 구버전 재기동이나 롤백을 빠르게 감지한다.

설치 전후 검사는 부모 폴더의 의존성을 이용하지 않도록 패키지 내부 의존성 manifest와 주요 서버 모듈 로딩을 확인한다. 독립 업데이터도 같은 검사를 사용하며, 같은 버전이라도 설치가 불완전하면 다시 다운로드한다. Windows 독립 업데이트 중 실행 중인 `update.bat`은 교체하지 않는다.

0.9.34 이하(Windows) 또는 1.1.8 이하(macOS, Linux)에서 새 버전을 받는 첫 전환은 구버전 업데이터가 수행한다. 구버전 macOS/Linux에서 `.update-tmp` 잔여 백업이나 `node_modules` 누락이 우려될 때는 서버를 종료하고 `./update.sh`를 실행하거나 새 압축 파일을 풀어 `save/`를 옮기는 경로가 안전하다. 릴리즈 CI는 최종 압축 파일을 다시 풀어 동봉된 Node로 서버를 실행하며, 테스트 저장 데이터는 배포 폴더 밖에 둔다.

| 배포 형태 | 업데이트 알림 | 웹 셀프 업데이트 |
| --- | --- | --- |
| 포터블 (`.portable` 존재) | 지원 | 지원 |
| Git 체크아웃 | 지원 | 지원하지 않음 |
| Docker | 지원 | 지원하지 않음 |
| Termux 및 기타 환경 | 지원 | 지원하지 않음 |

포터블 이외의 환경은 새 버전을 안내할 수 있지만 설치 방법이 서로 다르므로 서버가 파일을 직접 교체하지 않는다.

## 환경 변수

| 환경 변수 | 용도 |
| --- | --- |
| `RISU_UPDATE_CHECK=false` | 릴리즈 확인 기능을 비활성화한다. |
| `RISU_UPDATE_URL` | 기본 GitHub 최신 릴리즈 API 대신 사용할 주소를 지정한다. 응답은 GitHub Release JSON 형식이어야 한다. |

## 변경 파일

- `scripts/updater-recovery.cjs`: Windows 후처리 실패 시 이전 설치 복원
- `scripts/portable/update.bat`: Windows 실행 파일 후처리와 자동 롤백
- `server/node/server.cjs`: GitHub 최신 릴리즈 직접 조회, 대상 저장소 변경
- `server/node/release-update.cjs`: 릴리즈 태그 정규화와 버전 비교
- `scripts/updater.cjs`: 독립 업데이터 대상 저장소 변경
- `update.sh`: 소스 빌드용 업데이터의 대상 저장소와 압축 해제 디렉터리 규칙 변경
- `server/node/release-update.test.ts`: 버전 비교와 업데이트 판정 테스트
- `server/node/risubard-update-release.test.ts`: 서버와 스크립트의 저장소 대상 회귀 테스트

## 검증

다음 명령으로 변경을 검증했다.

```powershell
& '.\node_modules\.bin\vitest.cmd' run --config vitest.config.server.ts `
  server/node/release-update.test.ts `
  server/node/risubard-update-release.test.ts

node --check server/node/server.cjs
node --check server/node/release-update.cjs
node --check scripts/updater.cjs
& 'C:\Program Files\Git\bin\bash.exe' -n update.sh
```

결과는 테스트 파일 2개, 테스트 3개가 모두 통과했으며 세 CommonJS 파일과 `update.sh`의 구문 검사도 통과했다.

## 관련 코드

- 업데이트 확인과 셀프 업데이트: `server/node/server.cjs`
- GitHub 릴리즈 변환과 버전 비교: `server/node/release-update.cjs`
- 독립 포터블 업데이터: `scripts/updater.cjs`
- 소스 빌드용 업데이터: `update.sh`
- 릴리즈 빌드 및 초안 생성: `.github/workflows/release.yml`

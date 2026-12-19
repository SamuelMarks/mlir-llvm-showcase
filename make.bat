@echo off
REM SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
REM Passglass Windows Batch command runner (1:1 target parity with Makefile).
REM Node.js is natively managed by libscript (do not use mise or fnm).

IF "%PORT%"=="" SET PORT=8083
IF "%DEPLOY_DIR%"=="" SET DEPLOY_DIR=..\offscale.github.io\passglass
IF "%DEPLOY_STANDALONE_DIR%"=="" SET DEPLOY_STANDALONE_DIR=..\offscale.github.io\passglass-standalone

IF "%1"=="" GOTO help
IF "%1"=="help" GOTO help
IF "%1"=="build_docker" GOTO build_docker
IF "%1"=="run_docker" GOTO run_docker
IF "%1"=="test_docker" GOTO test_docker
IF "%1"=="clean_docker" GOTO clean_docker
IF "%1"=="build_docker_prod" GOTO build_docker_prod
IF "%1"=="run_docker_prod" GOTO run_docker_prod
IF "%1"=="test_docker_prod" GOTO test_docker_prod
IF "%1"=="clean_docker_prod" GOTO clean_docker_prod
IF "%1"=="build_production" GOTO build_production
IF "%1"=="build_production_docs" GOTO build_production_docs
IF "%1"=="docs" GOTO docs
IF "%1"=="build_production_standalone" GOTO build_production_standalone
IF "%1"=="deploy_static" GOTO deploy_static
IF "%1"=="deploy_standalone" GOTO deploy_standalone
IF "%1"=="build_wasm_local" GOTO build_wasm_local
IF "%1"=="build_local" GOTO build_local
IF "%1"=="serve_local" GOTO serve_local
IF "%1"=="dev" GOTO dev
IF "%1"=="preview_local" GOTO preview_local
IF "%1"=="test_local" GOTO test_local
IF "%1"=="e2e_local" GOTO e2e_local
IF "%1"=="test" GOTO test
IF "%1"=="coverage" GOTO coverage
IF "%1"=="lint" GOTO lint
IF "%1"=="typecheck" GOTO typecheck
IF "%1"=="check" GOTO check
IF "%1"=="clean" GOTO clean
echo Unknown target: %1
EXIT /B 1

:help
echo Passglass make.bat targets:
echo   build_wasm_local            Rebuild and stage public/wasm/*.wasm (optional ONLY=coblang^|rook^|olang)
echo   build_local                 Rebuild WASM modules and build static Vite 8 bundle (dist\)
echo   serve_local                 Rebuild WASM modules and serve Vite dev server on PORT=%PORT%
echo   dev                         Start Vite 8 dev server using staged public/wasm assets
echo   preview_local               Build production bundle and preview dist\ on PORT=%PORT%
echo   test_local                  Rebuild WASM modules and run Vitest test suite
echo   e2e_local                   Rebuild WASM modules, build dist\, and run 100%% coverage E2E suite
echo   test                        Run Vitest test suite against staged public/wasm assets
echo   coverage                    Run Vitest with 100%% Istanbul coverage enforcement
echo   lint                        Run strictest type-checked ESLint + repository hygiene audit
echo   typecheck                   Run TypeScript strict typecheck (tsc --noEmit)
echo   docs                        Verify 100%% AST TSDoc coverage and update README.md shields
echo   check                       Run all gates (lint, typecheck, 100%% docs, 100%% coverage, build)
echo   build_production            Clean npm ci install + static Vite 8 production build
echo   build_production_docs       Clean npm ci install + 100%% TSDoc gate + static production build
echo   build_production_standalone Clean npm ci install + production build for standalone preview
echo   deploy_static               Copy full WASM static bundle into %DEPLOY_DIR%
echo   deploy_standalone           Copy zero-WASM standalone preview into %DEPLOY_STANDALONE_DIR%
echo   build_docker                Build Alpine and Debian verification + NGINX static containers
echo   run_docker                  Start Debian (:8081) and Alpine (:8082) containers
echo   test_docker                 Build, run, smoke-test, extract artifacts, and clean containers
echo   clean_docker                Stop and remove verification containers and images
echo   build_docker_prod           Build lean Alpine and Debian production NGINX containers
echo   run_docker_prod             Start production Debian (:8083) and Alpine (:8084) containers
echo   test_docker_prod            Build, run, smoke-test, extract artifacts, and clean prod containers
echo   clean_docker_prod           Stop and remove production containers and images
echo   clean                       Remove dist\, coverage\, and extracted Docker artifact folders
GOTO :EOF

:build_docker
docker build -f alpine.Dockerfile -t passglass-alpine .
IF ERRORLEVEL 1 EXIT /B 1
docker build -f debian.Dockerfile -t passglass-debian .
IF ERRORLEVEL 1 EXIT /B 1
GOTO :EOF

:run_docker
docker run -d --name passglass-debian-cont -p 8081:80 passglass-debian
IF ERRORLEVEL 1 EXIT /B 1
docker run -d --name passglass-alpine-cont -p 8082:80 passglass-alpine
IF ERRORLEVEL 1 EXIT /B 1
GOTO :EOF

:test_docker
CALL make.bat build_docker
IF ERRORLEVEL 1 EXIT /B 1
CALL make.bat run_docker
IF ERRORLEVEL 1 EXIT /B 1
echo Waiting for containers to start...
timeout /t 5 /nobreak > NUL

echo Testing Debian container...
curl -fsS http://localhost:8081 | findstr /C:"Passglass" > NUL
IF ERRORLEVEL 1 (
    CALL make.bat clean_docker
    EXIT /B 1
)

echo Testing Alpine container...
curl -fsS http://localhost:8082 | findstr /C:"Passglass" > NUL
IF ERRORLEVEL 1 (
    CALL make.bat clean_docker
    EXIT /B 1
)

echo Copying build artifacts out...
docker cp passglass-debian-cont:/usr/share/nginx/html ./build-from-debian
docker cp passglass-alpine-cont:/usr/share/nginx/html ./build-from-alpine

CALL make.bat clean_docker
GOTO :EOF

:clean_docker
docker stop passglass-debian-cont passglass-alpine-cont
docker rm passglass-debian-cont passglass-alpine-cont
docker rmi passglass-debian passglass-alpine
GOTO :EOF

:build_docker_prod
docker build -f alpine.prod.Dockerfile -t passglass-alpine-prod .
IF ERRORLEVEL 1 EXIT /B 1
docker build -f debian.prod.Dockerfile -t passglass-debian-prod .
IF ERRORLEVEL 1 EXIT /B 1
GOTO :EOF

:run_docker_prod
docker run -d --name passglass-debian-prod-cont -p 8083:80 passglass-debian-prod
IF ERRORLEVEL 1 EXIT /B 1
docker run -d --name passglass-alpine-prod-cont -p 8084:80 passglass-alpine-prod
IF ERRORLEVEL 1 EXIT /B 1
GOTO :EOF

:test_docker_prod
CALL make.bat build_docker_prod
IF ERRORLEVEL 1 EXIT /B 1
CALL make.bat run_docker_prod
IF ERRORLEVEL 1 EXIT /B 1
echo Waiting for production containers to start...
timeout /t 5 /nobreak > NUL

echo Testing Debian production container...
curl -fsS http://localhost:8083 | findstr /C:"Passglass" > NUL
IF ERRORLEVEL 1 (
    CALL make.bat clean_docker_prod
    EXIT /B 1
)

echo Testing Alpine production container...
curl -fsS http://localhost:8084 | findstr /C:"Passglass" > NUL
IF ERRORLEVEL 1 (
    CALL make.bat clean_docker_prod
    EXIT /B 1
)

echo Copying production build artifacts out...
docker cp passglass-debian-prod-cont:/usr/share/nginx/html ./build-from-debian-prod
docker cp passglass-alpine-prod-cont:/usr/share/nginx/html ./build-from-alpine-prod

CALL make.bat clean_docker_prod
GOTO :EOF

:clean_docker_prod
docker stop passglass-debian-prod-cont passglass-alpine-prod-cont
docker rm passglass-debian-prod-cont passglass-alpine-prod-cont
docker rmi passglass-debian-prod passglass-alpine-prod
GOTO :EOF

:build_production
call npm ci
IF ERRORLEVEL 1 EXIT /B 1
call npm run build
IF ERRORLEVEL 1 EXIT /B 1
GOTO :EOF

:build_production_docs
call npm ci
IF ERRORLEVEL 1 EXIT /B 1
call npm run check:docs
IF ERRORLEVEL 1 EXIT /B 1
call npm run build
IF ERRORLEVEL 1 EXIT /B 1
GOTO :EOF

:docs
call npm run check:docs
IF ERRORLEVEL 1 EXIT /B 1
call npm run shields
IF ERRORLEVEL 1 EXIT /B 1
GOTO :EOF

:build_production_standalone
call npm ci
IF ERRORLEVEL 1 EXIT /B 1
call npm run build
IF ERRORLEVEL 1 EXIT /B 1
GOTO :EOF

:deploy_static
CALL make.bat build_production
IF ERRORLEVEL 1 EXIT /B 1
echo Deploying static WASM bundle to %DEPLOY_DIR%...
if exist "%DEPLOY_DIR%" rmdir /s /q "%DEPLOY_DIR%"
mkdir "%DEPLOY_DIR%"
xcopy /E /I /Y dist "%DEPLOY_DIR%"
IF ERRORLEVEL 1 EXIT /B 1
GOTO :EOF

:deploy_standalone
CALL make.bat build_production_standalone
IF ERRORLEVEL 1 EXIT /B 1
echo Deploying standalone zero-WASM preview bundle to %DEPLOY_STANDALONE_DIR%...
if exist "%DEPLOY_STANDALONE_DIR%" rmdir /s /q "%DEPLOY_STANDALONE_DIR%"
mkdir "%DEPLOY_STANDALONE_DIR%"
xcopy /E /I /Y dist "%DEPLOY_STANDALONE_DIR%"
IF ERRORLEVEL 1 EXIT /B 1
if exist "%DEPLOY_STANDALONE_DIR%\wasm" rmdir /s /q "%DEPLOY_STANDALONE_DIR%\wasm"
GOTO :EOF

:build_wasm_local
IF "%ONLY%"=="" (
    call bash scripts/build-wasm.sh
) ELSE (
    call bash scripts/build-wasm.sh --only=%ONLY%
)
IF ERRORLEVEL 1 EXIT /B 1
GOTO :EOF

:build_local
CALL make.bat build_wasm_local
IF ERRORLEVEL 1 EXIT /B 1
call npm run build
IF ERRORLEVEL 1 EXIT /B 1
GOTO :EOF

:serve_local
CALL make.bat build_wasm_local
IF ERRORLEVEL 1 EXIT /B 1
call npx vite --port %PORT%
GOTO :EOF

:dev
call npm run dev
GOTO :EOF

:preview_local
call npm run build
IF ERRORLEVEL 1 EXIT /B 1
call npx vite preview --port %PORT%
GOTO :EOF

:test_local
CALL make.bat build_wasm_local
IF ERRORLEVEL 1 EXIT /B 1
call npm test
IF ERRORLEVEL 1 EXIT /B 1
GOTO :EOF

:e2e_local
CALL make.bat build_wasm_local
IF ERRORLEVEL 1 EXIT /B 1
call npm run build
IF ERRORLEVEL 1 EXIT /B 1
call npm run test:coverage
IF ERRORLEVEL 1 EXIT /B 1
GOTO :EOF

:test
call npm test
IF ERRORLEVEL 1 EXIT /B 1
GOTO :EOF

:coverage
call npm run test:coverage
IF ERRORLEVEL 1 EXIT /B 1
GOTO :EOF

:lint
call npm run lint
IF ERRORLEVEL 1 EXIT /B 1
GOTO :EOF

:typecheck
call npm run typecheck
IF ERRORLEVEL 1 EXIT /B 1
GOTO :EOF

:check
call npm run check
IF ERRORLEVEL 1 EXIT /B 1
GOTO :EOF

:clean
if exist dist rmdir /s /q dist
if exist coverage rmdir /s /q coverage
if exist build-from-debian rmdir /s /q build-from-debian
if exist build-from-alpine rmdir /s /q build-from-alpine
if exist build-from-debian-prod rmdir /s /q build-from-debian-prod
if exist build-from-alpine-prod rmdir /s /q build-from-alpine-prod
GOTO :EOF

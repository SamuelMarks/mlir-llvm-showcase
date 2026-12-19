# SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
# Passglass cross-platform build, WASM staging, Docker verification, and quality Makefile.
# Node.js is natively managed by libscript (do not use mise or fnm).

export PATH := /usr/local/bin:/opt/homebrew/bin:$(PATH)

PORT ?= 8083
ONLY ?=
DEPLOY_DIR ?= ../offscale.github.io/passglass
DEPLOY_STANDALONE_DIR ?= ../offscale.github.io/passglass-standalone

.DEFAULT_GOAL := help

.PHONY: help \
	build_docker run_docker test_docker clean_docker \
	build_docker_prod run_docker_prod test_docker_prod clean_docker_prod \
	build_production build_production_docs docs \
	build_production_standalone deploy_static deploy_standalone \
	build_wasm_local build_local serve_local dev preview_local \
	test_local e2e_local test coverage lint typecheck check clean

help:
	@echo "Passglass Makefile targets:"
	@echo "  build_wasm_local            Rebuild & stage public/wasm/*.wasm (optional ONLY=coblang|rook|olang)"
	@echo "  build_local                 Rebuild WASM modules and build static Vite 8 bundle (dist/)"
	@echo "  serve_local                 Rebuild WASM modules and serve Vite dev server on PORT=$(PORT)"
	@echo "  dev                         Start Vite 8 dev server using staged public/wasm assets"
	@echo "  preview_local               Build production bundle and preview dist/ on PORT=$(PORT)"
	@echo "  test_local                  Rebuild WASM modules and run Vitest test suite"
	@echo "  e2e_local                   Rebuild WASM modules, build dist/, and run 100% coverage E2E suite"
	@echo "  test                        Run Vitest test suite against staged public/wasm assets"
	@echo "  coverage                    Run Vitest with 100% Istanbul coverage enforcement"
	@echo "  lint                        Run strictest type-checked ESLint + repository hygiene audit"
	@echo "  typecheck                   Run TypeScript strict typecheck (tsc --noEmit)"
	@echo "  docs                        Verify 100% AST TSDoc coverage and update README.md shields"
	@echo "  check                       Run all gates (lint, typecheck, 100% docs, 100% coverage, build)"
	@echo "  build_production            Clean npm ci install + static Vite 8 production build"
	@echo "  build_production_docs       Clean npm ci install + 100% TSDoc gate + static production build"
	@echo "  build_production_standalone Clean npm ci install + production build for standalone preview"
	@echo "  deploy_static               Copy full WASM static bundle into DEPLOY_DIR ($(DEPLOY_DIR))"
	@echo "  deploy_standalone           Copy zero-WASM standalone preview into $(DEPLOY_STANDALONE_DIR)"
	@echo "  build_docker                Build Alpine & Debian verification + NGINX static containers"
	@echo "  run_docker                  Start Debian (:8081) & Alpine (:8082) containers"
	@echo "  test_docker                 Build, run, smoke-test, extract artifacts, and clean containers"
	@echo "  clean_docker                Stop and remove verification containers and images"
	@echo "  build_docker_prod           Build lean Alpine & Debian production NGINX containers"
	@echo "  run_docker_prod             Start production Debian (:8083) & Alpine (:8084) containers"
	@echo "  test_docker_prod            Build, run, smoke-test, extract artifacts, and clean prod containers"
	@echo "  clean_docker_prod           Stop and remove production containers and images"
	@echo "  clean                       Remove dist/, coverage/, and extracted Docker artifact folders"

build_docker:
	docker build -f alpine.Dockerfile -t passglass-alpine .
	docker build -f debian.Dockerfile -t passglass-debian .

run_docker:
	docker run -d --name passglass-debian-cont -p 8081:80 passglass-debian
	docker run -d --name passglass-alpine-cont -p 8082:80 passglass-alpine

test_docker: build_docker run_docker
	@echo "Waiting for containers to start..."
	sleep 5
	@echo "Testing Debian container..."
	curl -fsS http://localhost:8081 | grep "Passglass"
	@echo "Testing Alpine container..."
	curl -fsS http://localhost:8082 | grep "Passglass"
	@echo "Copying build artifacts out..."
	docker cp passglass-debian-cont:/usr/share/nginx/html ./build-from-debian
	docker cp passglass-alpine-cont:/usr/share/nginx/html ./build-from-alpine
	@echo "Cleaning up..."
	$(MAKE) clean_docker

clean_docker:
	docker stop passglass-debian-cont passglass-alpine-cont || true
	docker rm passglass-debian-cont passglass-alpine-cont || true
	docker rmi passglass-debian passglass-alpine || true

build_docker_prod:
	docker build -f alpine.prod.Dockerfile -t passglass-alpine-prod .
	docker build -f debian.prod.Dockerfile -t passglass-debian-prod .

run_docker_prod:
	docker run -d --name passglass-debian-prod-cont -p 8083:80 passglass-debian-prod
	docker run -d --name passglass-alpine-prod-cont -p 8084:80 passglass-alpine-prod

test_docker_prod: build_docker_prod run_docker_prod
	@echo "Waiting for production containers to start..."
	sleep 5
	@echo "Testing Debian production container..."
	curl -fsS http://localhost:8083 | grep "Passglass"
	@echo "Testing Alpine production container..."
	curl -fsS http://localhost:8084 | grep "Passglass"
	@echo "Copying production build artifacts out..."
	docker cp passglass-debian-prod-cont:/usr/share/nginx/html ./build-from-debian-prod
	docker cp passglass-alpine-prod-cont:/usr/share/nginx/html ./build-from-alpine-prod
	@echo "Cleaning up..."
	$(MAKE) clean_docker_prod

clean_docker_prod:
	docker stop passglass-debian-prod-cont passglass-alpine-prod-cont || true
	docker rm passglass-debian-prod-cont passglass-alpine-prod-cont || true
	docker rmi passglass-debian-prod passglass-alpine-prod || true

build_production:
	npm ci
	npm run build

build_production_docs:
	npm ci
	npm run check:docs
	npm run build

docs:
	npm run check:docs
	npm run shields

build_production_standalone:
	npm ci
	npm run build

deploy_static: build_production
	@echo "Deploying static WASM bundle to $(DEPLOY_DIR)..."
	mkdir -p "$(DEPLOY_DIR)"
	rm -rf "$(DEPLOY_DIR)"/*
	cp -r dist/* "$(DEPLOY_DIR)/"

deploy_standalone: build_production_standalone
	@echo "Deploying standalone zero-WASM preview bundle to $(DEPLOY_STANDALONE_DIR)..."
	mkdir -p "$(DEPLOY_STANDALONE_DIR)"
	rm -rf "$(DEPLOY_STANDALONE_DIR)"/*
	cp -r dist/* "$(DEPLOY_STANDALONE_DIR)/"
	rm -rf "$(DEPLOY_STANDALONE_DIR)/wasm"

build_wasm_local:
	@if [ -n "$(ONLY)" ]; then \
		./scripts/build-wasm.sh --only="$(ONLY)"; \
	else \
		./scripts/build-wasm.sh; \
	fi

build_local: build_wasm_local
	npm run build

serve_local: build_wasm_local
	npx vite --port $(PORT)

dev:
	npm run dev

preview_local:
	npm run build
	npx vite preview --port $(PORT)

test_local: build_wasm_local
	npm test

e2e_local: build_wasm_local
	npm run build
	npm run test:coverage

test:
	npm test

coverage:
	npm run test:coverage

lint:
	npm run lint

typecheck:
	npm run typecheck

check:
	npm run check

clean:
	rm -rf dist coverage build-from-debian build-from-alpine build-from-debian-prod build-from-alpine-prod

# Builds and checks the contracts.

# A non-default SHELL makes the old GNU make shipped with macOS honour the
# exported PATH, which keeps Homebrew's outdated rustc from being picked up.
SHELL := /bin/bash
export PATH := $(HOME)/.cargo/bin:$(PATH)

WASM_DIR := target/contracts
BUILD := stellar contract build --locked

.PHONY: help check fmt fmt-check clippy test bench-budget build-wasm \
	mock-token mock-faucet mock-oracle mock-sushi mock-aquarius

help:
	@echo "make check         fmt-check + clippy + build-wasm + test"
	@echo "make build-wasm    optimized contracts into $(WASM_DIR)/"
	@echo "make test          all tests (builds the WASM they load first)"
	@echo "make bench-budget  print the 8-asset WASM resource tables, eUSD and the pool"

check: fmt-check clippy build-wasm test

fmt:
	cargo fmt --all

fmt-check:
	cargo fmt --all --check

clippy:
	cargo clippy --locked --workspace --all-targets -- -D warnings

# The eUSD budget tests and all tranche-vault tests load compiled WASM.
test: build-wasm
	cargo test --locked --workspace

bench-budget: build-wasm
	cargo test --locked -p elastic-vault budget -- --nocapture --test-threads=1
	cargo test --locked -p tranche-vault budget -- --nocapture --test-threads=1
	cargo test --locked -p basket-zapper budget -- --nocapture --test-threads=1

build-wasm: mock-token mock-faucet mock-oracle mock-sushi mock-aquarius
	$(BUILD) --package elastic-vault --out-dir $(WASM_DIR)
	$(BUILD) --package weusd-wrapper --out-dir $(WASM_DIR)
	$(BUILD) --package xbasket-token --out-dir $(WASM_DIR)
	$(BUILD) --package tranche-vault --out-dir $(WASM_DIR)
	$(BUILD) --package basket-zapper --out-dir $(WASM_DIR)
	$(BUILD) --package cross-chain-oft --out-dir $(WASM_DIR)
	$(BUILD) --package cross-chain-oracle --out-dir $(WASM_DIR)

# mock-rwa-faucet holds three contracts, each built with only its own feature.
# They share one Cargo output file, so they must never be built concurrently.
mock-token:
	$(BUILD) --package mock-rwa-faucet --no-default-features --features token --out-dir target/mocks/token
	@mkdir -p $(WASM_DIR) && cp target/mocks/token/mock_rwa_faucet.wasm $(WASM_DIR)/mock_token.wasm

mock-faucet: mock-token
	$(BUILD) --package mock-rwa-faucet --no-default-features --features faucet --out-dir target/mocks/faucet
	@cp target/mocks/faucet/mock_rwa_faucet.wasm $(WASM_DIR)/basket_faucet.wasm

mock-oracle: mock-faucet
	$(BUILD) --package mock-rwa-faucet --no-default-features --features oracle --out-dir target/mocks/oracle
	@cp target/mocks/oracle/mock_rwa_faucet.wasm $(WASM_DIR)/stress_oracle.wasm

mock-sushi:
	$(BUILD) --package mock-dex-pools --no-default-features --features sushi --out-dir target/mocks/sushi
	@mkdir -p $(WASM_DIR) && cp target/mocks/sushi/mock_dex_pools.wasm $(WASM_DIR)/mock_sushi_pool.wasm

mock-aquarius: mock-sushi
	$(BUILD) --package mock-dex-pools --no-default-features --features aquarius --out-dir target/mocks/aquarius
	@cp target/mocks/aquarius/mock_dex_pools.wasm $(WASM_DIR)/mock_aquarius_pool.wasm

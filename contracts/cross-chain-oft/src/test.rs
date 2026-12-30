#![cfg(test)]

use super::*;
use soroban_sdk::{
    address_payload::AddressPayload,
    contract, contractimpl,
    testutils::{Address as _, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    Address, Bytes, BytesN, Env, String, Vec,
};

const BASE_SEPOLIA_EID: u32 = 40245;
const STELLAR_TESTNET_EID: u32 = 40600;
const FIXED_XLM_FEE: i128 = 5_000_000; // 0.5 XLM

#[contracttype]
#[derive(Clone)]
enum MockEpKey {
    NativeToken,
    Delegate(Address),
    Cleared(BytesN<32>),
    LastParams,
    LastCompose,
    Nonce,
}

#[contract]
pub struct MockEndpointV2;

#[contractimpl]
impl MockEndpointV2 {
    pub fn __constructor(env: Env, native_token: Address) {
        env.storage()
            .instance()
            .set(&MockEpKey::NativeToken, &native_token);
        env.storage().instance().set(&MockEpKey::Nonce, &0u64);
    }

    pub fn eid(_env: Env) -> u32 {
        STELLAR_TESTNET_EID
    }

    pub fn native_token(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&MockEpKey::NativeToken)
            .unwrap()
    }

    pub fn set_delegate(env: Env, oapp: Address, new_delegate: Option<Address>) {
        oapp.require_auth();
        if let Some(d) = new_delegate {
            env.storage().instance().set(&MockEpKey::Delegate(oapp), &d);
        }
    }

    pub fn delegate(env: Env, oapp: Address) -> Option<Address> {
        env.storage().instance().get(&MockEpKey::Delegate(oapp))
    }

    pub fn quote(_env: Env, _sender: Address, _params: MessagingParams) -> MessagingFee {
        MessagingFee {
            native_fee: FIXED_XLM_FEE,
            zro_fee: 0,
        }
    }

    pub fn send(
        env: Env,
        sender: Address,
        params: MessagingParams,
        _refund_address: Address,
    ) -> MessagingReceipt {
        sender.require_auth();
        let native: Address = env
            .storage()
            .instance()
            .get(&MockEpKey::NativeToken)
            .unwrap();
        let bal = TokenClient::new(&env, &native).balance(&env.current_contract_address());
        assert!(bal >= FIXED_XLM_FEE, "endpoint did not receive native fee");

        let nonce: u64 = env.storage().instance().get(&MockEpKey::Nonce).unwrap_or(0) + 1;
        env.storage().instance().set(&MockEpKey::Nonce, &nonce);
        env.storage()
            .instance()
            .set(&MockEpKey::LastParams, &params);

        let mut guid_bytes = [0u8; 32];
        guid_bytes[24..32].copy_from_slice(&nonce.to_be_bytes());
        MessagingReceipt {
            fee: MessagingFee {
                native_fee: FIXED_XLM_FEE,
                zro_fee: 0,
            },
            guid: BytesN::from_array(&env, &guid_bytes),
            nonce,
        }
    }

    pub fn clear(
        env: Env,
        caller: Address,
        _origin: Origin,
        receiver: Address,
        guid: BytesN<32>,
        _message: Bytes,
    ) {
        caller.require_auth();
        assert_eq!(caller, receiver);
        let key = MockEpKey::Cleared(guid);
        assert!(
            !env.storage().instance().has(&key),
            "guid already cleared (replay)"
        );
        env.storage().instance().set(&key, &true);
    }

    pub fn send_compose(
        env: Env,
        from: Address,
        to: Address,
        guid: BytesN<32>,
        index: u32,
        message: Bytes,
    ) {
        from.require_auth();
        env.storage()
            .instance()
            .set(&MockEpKey::LastCompose, &(from, to, guid, index, message));
    }

    pub fn last_params(env: Env) -> MessagingParams {
        env.storage()
            .instance()
            .get(&MockEpKey::LastParams)
            .unwrap()
    }

    pub fn last_compose(env: Env) -> (Address, Address, BytesN<32>, u32, Bytes) {
        env.storage()
            .instance()
            .get(&MockEpKey::LastCompose)
            .unwrap()
    }
}

fn type3_gas_option(env: &Env, gas: u128) -> Bytes {
    // 0x0003 | worker=1 | size=17 (0x0011) | opt_type=1 | gas_be16
    let mut b = Bytes::new(env);
    b.extend_from_slice(&[0x00, 0x03, 0x01, 0x00, 0x11, 0x01]);
    b.extend_from_slice(&gas.to_be_bytes());
    b
}

#[test]
fn inbound_mint_matches_solidity_oft_wire_vector_and_prevents_replay() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_798_600_000);

    let owner = Address::generate(&env);
    let delegate = Address::generate(&env);
    let xlm_admin = Address::generate(&env);
    let xlm = env.register_stellar_asset_contract_v2(xlm_admin).address();
    let ep_id = env.register(MockEndpointV2, (xlm.clone(),));
    let oft_id = env.register(
        CrossChainOft,
        (
            owner.clone(),
            ep_id.clone(),
            delegate.clone(),
            String::from_str(&env, "Halley Bridged Steakhouse USDC"),
            String::from_str(&env, "hSTEAKUSDC"),
        ),
    );
    let oft = CrossChainOftClient::new(&env, &oft_id);

    let peer = BytesN::from_array(&env, &[0x42u8; 32]);
    oft.set_peer(&BASE_SEPOLIA_EID, &Some(peer.clone()));
    assert_eq!(oft.decimals(), 8);
    assert_eq!(oft.shared_decimals(), 8);

    // Exact 40-byte wire vector matching `BaseYieldBridgeTest::testOftAdapterSharedDecimalsAndWireEncoding`:
    // recipient = 32-byte Ed25519 key, amount_sd = 100_12345678 (100.12345678 hSTEAKUSDC)
    let recipient_pk = BytesN::from_array(&env, &[0xAAu8; 32]);
    let recipient_addr =
        AddressPayload::AccountIdPublicKeyEd25519(recipient_pk.clone()).to_address(&env);
    let amount_sd: u64 = 10_012_345_678;

    let mut wire = Bytes::from_slice(&env, &recipient_pk.to_array());
    wire.extend_from_slice(&amount_sd.to_be_bytes());
    assert_eq!(wire.len(), 40);

    let origin = Origin {
        nonce: 1,
        sender: peer.clone(),
        src_eid: BASE_SEPOLIA_EID,
    };
    let guid = BytesN::from_array(&env, &[0x99u8; 32]);
    let executor = Address::generate(&env);

    assert!(oft.allow_initialize_path(&origin));
    oft.lz_receive(&executor, &origin, &guid, &wire, &Bytes::new(&env), &0);

    assert_eq!(oft.balance(&recipient_addr), i128::from(amount_sd));
    assert_eq!(oft.total_supply(), i128::from(amount_sd));

    // Replay with same GUID must panic in EndpointV2::clear.
    let replay = oft.try_lz_receive(&executor, &origin, &guid, &wire, &Bytes::new(&env), &0);
    assert!(replay.is_err());

    // Unknown peer is rejected cleanly.
    let bad_origin = Origin {
        nonce: 2,
        sender: BytesN::from_array(&env, &[0x11u8; 32]),
        src_eid: BASE_SEPOLIA_EID,
    };
    let bad = oft.try_lz_receive(
        &executor,
        &bad_origin,
        &BytesN::from_array(&env, &[0x88u8; 32]),
        &wire,
        &Bytes::new(&env),
        &0,
    );
    assert_eq!(bad, Err(Ok(Error::InvalidPeer)));
}

#[test]
fn outbound_send_burns_pays_xlm_fee_and_emits_evm_oft_payload() {
    let env = Env::default();
    env.mock_all_auths();

    let owner = Address::generate(&env);
    let xlm_admin = Address::generate(&env);
    let xlm = env.register_stellar_asset_contract_v2(xlm_admin).address();
    let ep_id = env.register(MockEndpointV2, (xlm.clone(),));
    let oft_id = env.register(
        CrossChainOft,
        (
            owner.clone(),
            ep_id.clone(),
            owner.clone(),
            String::from_str(&env, "Halley Bridged sUSDS"),
            String::from_str(&env, "hSUSDS"),
        ),
    );
    let oft = CrossChainOftClient::new(&env, &oft_id);
    let ep = MockEndpointV2Client::new(&env, &ep_id);

    let base_peer = BytesN::from_array(&env, &[0x55u8; 32]);
    oft.set_peer(&BASE_SEPOLIA_EID, &Some(base_peer.clone()));

    let mut enforced = Vec::new(&env);
    enforced.push_back(EnforcedOptionParam {
        eid: BASE_SEPOLIA_EID,
        msg_type: MSG_TYPE_SEND,
        options: Some(type3_gas_option(&env, 250_000)),
    });
    oft.set_enforced_options(&enforced);

    // Mint 50.00000000 hSUSDS to `user` via inbound lz_receive (registered contract address in testutils).
    let user = Address::generate(&env);
    let user_b32 = match user.to_payload().unwrap() {
        AddressPayload::ContractIdHash(h) => {
            oft.set_contract_recipient(&h, &true);
            h
        }
        AddressPayload::AccountIdPublicKeyEd25519(pk) => pk,
    };
    let in_wire = codec::encode_oft_msg(&env, &user_b32, 5_000_000_000, None, &Bytes::new(&env));
    oft.lz_receive(
        &Address::generate(&env),
        &Origin {
            nonce: 1,
            sender: base_peer.clone(),
            src_eid: BASE_SEPOLIA_EID,
        },
        &BytesN::from_array(&env, &[0x01u8; 32]),
        &in_wire,
        &Bytes::new(&env),
        &0,
    );

    // Fund user with XLM to pay LayerZero fee, then bridge 25.50000000 back to Base.
    StellarAssetClient::new(&env, &xlm).mint(&user, &10_000_000);
    let evm_to = BytesN::from_array(
        &env,
        &[
            0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, // 12 zero-pad bytes for 20-byte EVM address
            0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
            0x00, 0x00, 0x00, 0x00, 0x0B, 0x0B,
        ],
    );
    let send_param = SendParam {
        amount_ld: 2_550_000_000,
        compose_msg: Bytes::new(&env),
        dst_eid: BASE_SEPOLIA_EID,
        extra_options: Bytes::new(&env),
        min_amount_ld: 2_550_000_000,
        oft_cmd: Bytes::new(&env),
        to: evm_to.clone(),
    };

    let fee = oft.quote_send(&user, &send_param, &false);
    assert_eq!(fee.native_fee, FIXED_XLM_FEE);

    let (_msg_receipt, oft_receipt) = oft.send(&user, &send_param, &fee, &user);
    assert_eq!(oft_receipt.amount_sent_ld, 2_550_000_000);
    assert_eq!(oft.balance(&user), 2_450_000_000);
    assert_eq!(oft.total_supply(), 2_450_000_000);
    assert_eq!(TokenClient::new(&env, &xlm).balance(&ep_id), FIXED_XLM_FEE);

    // Exact 40-byte payload matches `BaseYieldBridgeTest::testOftAdapterUnlockFromStellar`.
    let sent = ep.last_params();
    assert_eq!(sent.dst_eid, BASE_SEPOLIA_EID);
    assert_eq!(sent.receiver, base_peer);
    assert_eq!(sent.message.len(), 40);
    let expected = codec::encode_oft_msg(&env, &evm_to, 2_550_000_000, None, &Bytes::new(&env));
    assert_eq!(sent.message, expected);

    // Public burn is disabled.
    assert!(oft.try_burn(&user, &1).is_err());
}

#[test]
fn composed_inbound_mints_to_contract_and_queues_send_compose() {
    let env = Env::default();
    env.mock_all_auths();

    let owner = Address::generate(&env);
    let xlm = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    let ep_id = env.register(MockEndpointV2, (xlm,));
    let oft_id = env.register(
        CrossChainOft,
        (
            owner.clone(),
            ep_id.clone(),
            owner.clone(),
            String::from_str(&env, "Halley Bridged Steakhouse USDC"),
            String::from_str(&env, "hSTEAKUSDC"),
        ),
    );
    let oft = CrossChainOftClient::new(&env, &oft_id);
    let ep = MockEndpointV2Client::new(&env, &ep_id);

    let peer = BytesN::from_array(&env, &[0x77u8; 32]);
    oft.set_peer(&BASE_SEPOLIA_EID, &Some(peer.clone()));

    let target_contract_hash = BytesN::from_array(&env, &[0xCCu8; 32]);
    let target_contract =
        AddressPayload::ContractIdHash(target_contract_hash.clone()).to_address(&env);
    let evm_sender = BytesN::from_array(&env, &[0xDDu8; 32]);
    let compose_note = Bytes::from_slice(&env, b"order#42");
    let wire = codec::encode_oft_msg(
        &env,
        &target_contract_hash,
        1_234_000_000,
        Some(&evm_sender),
        &compose_note,
    );

    let guid = BytesN::from_array(&env, &[0x5Au8; 32]);
    oft.lz_receive(
        &Address::generate(&env),
        &Origin {
            nonce: 7,
            sender: peer,
            src_eid: BASE_SEPOLIA_EID,
        },
        &guid,
        &wire,
        &Bytes::new(&env),
        &0,
    );

    assert_eq!(oft.balance(&target_contract), 1_234_000_000);
    let (from, to, c_guid, idx, c_msg) = ep.last_compose();
    assert_eq!(from, oft_id);
    assert_eq!(to, target_contract);
    assert_eq!(c_guid, guid);
    assert_eq!(idx, 0);
    // 8 (nonce) + 4 (src_eid) + 32 (amount_ld) + 32 (compose_from) + 8 ("order#42") = 84 bytes
    assert_eq!(c_msg.len(), 84);
}

#[test]
fn six_decimal_oft_locks_decimals_once_set_or_minted() {
    let env = Env::default();
    env.mock_all_auths();

    let owner = Address::generate(&env);
    let xlm = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    let ep_id = env.register(MockEndpointV2, (xlm,));
    let oft_id = env.register(
        CrossChainOft,
        (
            owner.clone(),
            ep_id,
            owner,
            String::from_str(&env, "Halley Bridged Maple syrupUSDC"),
            String::from_str(&env, "hSYRUPUSDC"),
        ),
    );
    let oft = CrossChainOftClient::new(&env, &oft_id);

    assert_eq!(oft.decimals(), 8);
    assert_eq!(oft.shared_decimals(), 8);
    assert_eq!(oft.try_set_decimals(&5), Err(Ok(Error::InvalidDecimals)));
    assert_eq!(oft.try_set_decimals(&9), Err(Ok(Error::InvalidDecimals)));

    oft.set_decimals(&6);
    assert_eq!(oft.decimals(), 6);
    assert_eq!(oft.shared_decimals(), 6);
    assert_eq!(oft.decimal_conversion_rate(), 1);
    assert_eq!(oft.symbol(), String::from_str(&env, "hSYRUPUSDC"));
    assert_eq!(oft.try_set_decimals(&8), Err(Ok(Error::DecimalsLocked)));
}

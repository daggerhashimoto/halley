//! Exact LayerZero V2 Soroban Endpoint & OFT wire types.
//!
//! Matches the live `EndpointV2` interfaces deployed on Stellar Testnet
//! (`CALTBA5S6GRJEHAXFP45LGGLKWWAF7HTZCPNUBUJF2HWWRRLQNV35AIV`, EID 40600) and
//! Stellar Mainnet (`CCQLLRE5JBAWYCW3KTWOIWLMFDUOKROQVZNSALQMGOSXNW3ERUOWTZGK`, EID 30600).

use soroban_sdk::{contractclient, contracttype, Address, Bytes, BytesN, Env};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Origin {
    pub nonce: u64,
    pub sender: BytesN<32>,
    pub src_eid: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MessagingParams {
    pub dst_eid: u32,
    pub message: Bytes,
    pub options: Bytes,
    pub pay_in_zro: bool,
    pub receiver: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MessagingFee {
    pub native_fee: i128,
    pub zro_fee: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MessagingReceipt {
    pub fee: MessagingFee,
    pub guid: BytesN<32>,
    pub nonce: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EnforcedOptionParam {
    pub eid: u32,
    pub msg_type: u32,
    pub options: Option<Bytes>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SendParam {
    pub amount_ld: i128,
    pub compose_msg: Bytes,
    pub dst_eid: u32,
    pub extra_options: Bytes,
    pub min_amount_ld: i128,
    pub oft_cmd: Bytes,
    pub to: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OFTLimit {
    pub max_amount_ld: i128,
    pub min_amount_ld: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OFTReceipt {
    pub amount_received_ld: i128,
    pub amount_sent_ld: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OFTFeeDetail {
    pub description: Bytes,
    pub fee_amount_ld: i128,
}

#[contractclient(name = "EndpointV2Client")]
pub trait EndpointV2Interface {
    fn eid(env: Env) -> u32;
    fn native_token(env: Env) -> Address;
    fn set_delegate(env: Env, oapp: Address, new_delegate: Option<Address>);
    fn quote(env: Env, sender: Address, params: MessagingParams) -> MessagingFee;
    fn send(
        env: Env,
        sender: Address,
        params: MessagingParams,
        refund_address: Address,
    ) -> MessagingReceipt;
    fn clear(
        env: Env,
        caller: Address,
        origin: Origin,
        receiver: Address,
        guid: BytesN<32>,
        message: Bytes,
    );
    fn send_compose(
        env: Env,
        from: Address,
        to: Address,
        guid: BytesN<32>,
        index: u32,
        message: Bytes,
    );
}

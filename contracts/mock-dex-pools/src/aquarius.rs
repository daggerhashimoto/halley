use soroban_sdk::{
    contract, contractimpl, contracttype, token::TokenClient, vec, Address, Env, Vec,
};

use crate::{cp_amount_in, cp_amount_out, extend_instance};

#[contracttype]
#[derive(Clone)]
enum AquaKey {
    Tokens,
    FeeBps,
}

#[contract]
pub struct MockAquariusPool;

#[contractimpl]
impl MockAquariusPool {
    pub fn __constructor(env: Env, token0: Address, token1: Address, fee_bps: u32) {
        env.storage()
            .instance()
            .set(&AquaKey::Tokens, &vec![&env, token0, token1]);
        env.storage().instance().set(&AquaKey::FeeBps, &fee_bps);
        extend_instance(&env);
    }

    pub fn get_tokens(env: Env) -> Vec<Address> {
        env.storage().instance().get(&AquaKey::Tokens).unwrap()
    }

    pub fn get_reserves(env: Env) -> Vec<u128> {
        let tokens: Vec<Address> = env.storage().instance().get(&AquaKey::Tokens).unwrap();
        let pool = env.current_contract_address();
        let mut out = Vec::new(&env);
        for tok in tokens.iter() {
            out.push_back(TokenClient::new(&env, &tok).balance(&pool) as u128);
        }
        out
    }

    pub fn estimate_swap(env: Env, in_idx: u32, out_idx: u32, in_amount: u128) -> u128 {
        let (_, _, res_in, res_out, fee) = pair(&env, in_idx, out_idx);
        cp_amount_out(&env, res_in, res_out, in_amount, fee)
    }

    pub fn estimate_swap_strict_receive(
        env: Env,
        in_idx: u32,
        out_idx: u32,
        out_amount: u128,
    ) -> u128 {
        let (_, _, res_in, res_out, fee) = pair(&env, in_idx, out_idx);
        cp_amount_in(&env, res_in, res_out, out_amount, fee)
    }

    pub fn swap(
        env: Env,
        user: Address,
        in_idx: u32,
        out_idx: u32,
        in_amount: u128,
        out_min: u128,
    ) -> u128 {
        user.require_auth();
        let (in_tok, out_tok, res_in, res_out, fee) = pair(&env, in_idx, out_idx);
        let out_amount = cp_amount_out(&env, res_in, res_out, in_amount, fee);
        assert!(out_amount >= out_min, "OutMinNotSatisfied");

        let pool = env.current_contract_address();
        TokenClient::new(&env, &in_tok).transfer(&user, &pool, &(in_amount as i128));
        TokenClient::new(&env, &out_tok).transfer(&pool, &user, &(out_amount as i128));
        extend_instance(&env);
        out_amount
    }

    /// Pulls `in_max` upfront and refunds `in_max - actual_in`, matching live
    /// Mainnet Aquarius (`CCKGQSQG...L2AD`).
    pub fn swap_strict_receive(
        env: Env,
        user: Address,
        in_idx: u32,
        out_idx: u32,
        out_amount: u128,
        in_max: u128,
    ) -> u128 {
        user.require_auth();
        let (in_tok, out_tok, res_in, res_out, fee) = pair(&env, in_idx, out_idx);
        let actual_in = cp_amount_in(&env, res_in, res_out, out_amount, fee);
        assert!(actual_in <= in_max, "InMaxNotSatisfied");

        let pool = env.current_contract_address();
        let in_client = TokenClient::new(&env, &in_tok);
        in_client.transfer(&user, &pool, &(in_max as i128));
        let refund = in_max - actual_in;
        if refund > 0 {
            in_client.transfer(&pool, &user, &(refund as i128));
        }
        TokenClient::new(&env, &out_tok).transfer(&pool, &user, &(out_amount as i128));
        extend_instance(&env);
        actual_in
    }
}

fn pair(env: &Env, in_idx: u32, out_idx: u32) -> (Address, Address, u128, u128, u32) {
    assert_ne!(in_idx, out_idx, "same token");
    let tokens: Vec<Address> = env.storage().instance().get(&AquaKey::Tokens).unwrap();
    let fee: u32 = env.storage().instance().get(&AquaKey::FeeBps).unwrap();
    let in_tok = tokens.get(in_idx).expect("in_idx");
    let out_tok = tokens.get(out_idx).expect("out_idx");
    let pool = env.current_contract_address();
    let res_in = TokenClient::new(env, &in_tok).balance(&pool) as u128;
    let res_out = TokenClient::new(env, &out_tok).balance(&pool) as u128;
    (in_tok, out_tok, res_in, res_out, fee)
}

// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title MandateRegistry — on-chain anchor for HSP Payment Mandates
/// @notice Stores the hash of each authorised Payment Mandate together with
///         the hash of the spending policy that authorised it, so any third
///         party can audit *which policy* allowed a payment, complementing
///         the settlement proof (tx hash) produced by the HSP Gateway.
/// @dev    Hackathon skeleton. Target: HSK Chain testnet (chain ID 133)
///         first; mainnet (177) only if the team is selected for the demo
///         and deployment is approved.
contract MandateRegistry {
    struct Record {
        address payer;
        address payee;
        uint256 amount; // 6-dec base units
        bytes32 termsHash;
        bytes32 policyHash;
        uint64 settledAt;
        bytes32 settlementTx; // tx hash reported by the HSP Gateway
    }

    mapping(bytes32 => Record) public records; // mandateDigest => Record
    event MandateAnchored(bytes32 indexed mandateDigest, address indexed payer, address indexed payee, bytes32 policyHash);
    event SettlementLinked(bytes32 indexed mandateDigest, bytes32 settlementTx);

    /// Anchor a mandate at signing time (before Gateway submission).
    function anchorMandate(
        bytes32 mandateDigest,
        address payee,
        uint256 amount,
        bytes32 termsHash,
        bytes32 policyHash
    ) external {
        require(records[mandateDigest].payer == address(0), "already anchored");
        records[mandateDigest] = Record({
            payer: msg.sender,
            payee: payee,
            amount: amount,
            termsHash: termsHash,
            policyHash: policyHash,
            settledAt: 0,
            settlementTx: bytes32(0)
        });
        emit MandateAnchored(mandateDigest, msg.sender, payee, policyHash);
    }

    /// Link the HSP settlement tx hash once the Gateway confirms execution.
    function linkSettlement(bytes32 mandateDigest, bytes32 settlementTx) external {
        Record storage r = records[mandateDigest];
        require(r.payer == msg.sender, "not the payer");
        require(r.settledAt == 0, "already settled");
        r.settlementTx = settlementTx;
        r.settledAt = uint64(block.timestamp);
        emit SettlementLinked(mandateDigest, settlementTx);
    }
}

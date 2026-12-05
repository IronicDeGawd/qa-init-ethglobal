// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IERC20 {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function balanceOf(address a) external view returns (uint256);
}

/// Phase 0 spike: can a contract hold an HTS token, pay it out on the agent's
/// say-so, and schedule its own refund via the Hedera Schedule Service (HIP-1215)?
contract SpikeEscrow {
    address constant HTS = address(0x167);
    address constant HSS = address(0x16b);
    int64 constant SUCCESS = 22;

    address public immutable token;
    address public immutable agent;
    address public funder;

    int64 public associateRc;
    int64 public lastScheduleRc;
    address public lastSchedule;
    uint256 public refundedAmount;

    constructor(address _token) payable {
        token = _token;
        agent = msg.sender;
        (bool ok, bytes memory res) = HTS.call(
            abi.encodeWithSignature("associateToken(address,address)", address(this), _token)
        );
        associateRc = ok ? abi.decode(res, (int64)) : int64(-1);
    }

    receive() external payable {}

    function fund(uint256 amount) external {
        funder = msg.sender;
        require(IERC20(token).transferFrom(msg.sender, address(this), amount), "fund failed");
    }

    function payout(address to, uint256 amount) external {
        require(msg.sender == agent, "only agent");
        require(IERC20(token).transfer(to, amount), "payout failed");
    }

    function scheduleRefund(uint256 secondsFromNow, uint256 gasLimit) external {
        require(msg.sender == agent, "only agent");
        (bool ok, bytes memory res) = HSS.call(
            abi.encodeWithSignature(
                "scheduleCall(address,uint256,uint256,uint64,bytes)",
                address(this),
                block.timestamp + secondsFromNow,
                gasLimit,
                uint64(0),
                abi.encodeWithSignature("refund()")
            )
        );
        if (ok) {
            (int64 rc, address sched) = abi.decode(res, (int64, address));
            lastScheduleRc = rc;
            lastSchedule = sched;
        } else {
            lastScheduleRc = -1;
        }
    }

    function refund() external {
        require(msg.sender == address(this) || msg.sender == agent, "not allowed");
        uint256 bal = IERC20(token).balanceOf(address(this));
        refundedAmount = bal;
        if (bal > 0) require(IERC20(token).transfer(funder, bal), "refund failed");
    }
}

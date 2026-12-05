// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IERC20 {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

/// @title qa-init CampaignEscrow
/// @notice Holds developers' testing budgets in USDC (HTS token via its ERC-20 facade).
/// Only the agent can release money, and only to testers (payouts) or to the
/// fee treasury (fees and slashed bonds). Leftover budget is refunded to the
/// developer at campaign end by a call the contract schedules for itself (HIP-1215).
contract CampaignEscrow {
    address constant HTS = address(0x167);
    address constant HSS = address(0x16b);
    int64 constant SUCCESS = 22;

    // --- configuration (6-decimal USDC units)
    address public immutable token;
    address public immutable agent;
    address public immutable treasury;
    uint256 public constant FEE_BPS = 1000; // 10% of each payout, charged on top
    uint256 public constant REPORT_FEE = 50_000; // 0.05 USDC per bug report
    uint256 public constant BOND = 500_000; // 0.50 USDC per tester
    uint256 public constant SLASH = 100_000; // 0.10 USDC per NOT_REPRODUCED report
    uint256 public constant REFUND_GAS = 400_000;

    enum Status { None, Active, Ended }

    struct Campaign {
        address developer;
        uint256 remaining; // budget not yet paid out
        uint256 paidOut; // to testers
        uint256 fees; // to treasury
        uint64 endsAt;
        Status status;
        address refundSchedule;
    }

    uint256 public campaignCount;
    mapping(uint256 => Campaign) public campaigns;
    mapping(address => uint256) public bonds;
    int64 public associateRc;

    event CampaignCreated(uint256 indexed id, address indexed developer, uint256 budget, uint64 endsAt, int64 scheduleRc, address schedule);
    event Payout(uint256 indexed id, address indexed tester, uint256 amount, uint256 fee, bytes32 verdictHash);
    event ReportFee(uint256 indexed id, uint256 fee, bytes32 reportHash);
    event BondStaked(address indexed tester, uint256 amount, uint256 total);
    event Slashed(address indexed tester, uint256 amount, bytes32 verdictHash);
    event BondWithdrawn(address indexed tester, uint256 amount);
    event Refunded(uint256 indexed id, address indexed developer, uint256 amount);

    error NotAgent();
    error NotAllowed();
    error BadCampaign();
    error InsufficientBudget();
    error InsufficientBond();
    error TransferFailed();

    modifier onlyAgent() {
        if (msg.sender != agent) revert NotAgent();
        _;
    }

    constructor(address _token, address _treasury) payable {
        token = _token;
        agent = msg.sender;
        treasury = _treasury;
        (bool ok, bytes memory res) =
            HTS.call(abi.encodeWithSignature("associateToken(address,address)", address(this), _token));
        associateRc = ok ? abi.decode(res, (int64)) : int64(-1);
    }

    /// HBAR sent here pays for the contract's own scheduled refunds.
    receive() external payable {}

    // ------------------------------------------------------------------ developer

    /// @notice Fund a new campaign. Caller must have approved `budget` USDC to this contract.
    function createCampaign(uint256 budget, uint64 duration) external returns (uint256 id) {
        if (budget == 0 || duration == 0) revert BadCampaign();
        _pull(msg.sender, budget);
        id = ++campaignCount;
        Campaign storage c = campaigns[id];
        c.developer = msg.sender;
        c.remaining = budget;
        c.endsAt = uint64(block.timestamp) + duration;
        c.status = Status.Active;

        (int64 rc, address sched) = _scheduleRefund(id, c.endsAt);
        c.refundSchedule = sched;
        emit CampaignCreated(id, msg.sender, budget, c.endsAt, rc, sched);
    }

    /// @notice Return leftover budget. Runs automatically at campaign end (scheduled),
    /// or can be called by the developer or the agent after the end time.
    function refund(uint256 id) external {
        Campaign storage c = campaigns[id];
        if (c.status != Status.Active) revert BadCampaign();
        bool scheduled = msg.sender == address(this);
        bool afterEnd = block.timestamp >= c.endsAt && (msg.sender == c.developer || msg.sender == agent);
        if (!scheduled && !afterEnd) revert NotAllowed();
        uint256 amount = c.remaining;
        c.remaining = 0;
        c.status = Status.Ended;
        if (amount > 0) _push(c.developer, amount);
        emit Refunded(id, c.developer, amount);
    }

    // ------------------------------------------------------------------ tester

    function stakeBond(uint256 amount) external {
        if (amount == 0) revert InsufficientBond();
        _pull(msg.sender, amount);
        bonds[msg.sender] += amount;
        emit BondStaked(msg.sender, amount, bonds[msg.sender]);
    }

    function withdrawBond(uint256 amount) external {
        if (amount == 0 || bonds[msg.sender] < amount) revert InsufficientBond();
        bonds[msg.sender] -= amount;
        _push(msg.sender, amount);
        emit BondWithdrawn(msg.sender, amount);
    }

    function hasBond(address tester) external view returns (bool) {
        return bonds[tester] >= SLASH;
    }

    // ------------------------------------------------------------------ agent

    /// @notice Pay a tester for a verified bug or session; 10% fee on top goes to the treasury.
    function payout(uint256 id, address tester, uint256 amount, bytes32 verdictHash) external onlyAgent {
        Campaign storage c = _active(id);
        if (tester == c.developer) revert NotAllowed(); // no self-payouts
        uint256 fee = (amount * FEE_BPS) / 10_000;
        if (c.remaining < amount + fee) revert InsufficientBudget();
        c.remaining -= amount + fee;
        c.paidOut += amount;
        c.fees += fee;
        _push(tester, amount);
        if (fee > 0) _push(treasury, fee);
        emit Payout(id, tester, amount, fee, verdictHash);
    }

    /// @notice Flat verification fee for each bug report, whatever the verdict.
    function chargeReportFee(uint256 id, bytes32 reportHash) external onlyAgent {
        Campaign storage c = _active(id);
        if (c.remaining < REPORT_FEE) revert InsufficientBudget();
        c.remaining -= REPORT_FEE;
        c.fees += REPORT_FEE;
        _push(treasury, REPORT_FEE);
        emit ReportFee(id, REPORT_FEE, reportHash);
    }

    /// @notice Slash a tester's bond for a NOT_REPRODUCED report.
    function slash(address tester, bytes32 verdictHash) external onlyAgent {
        if (bonds[tester] < SLASH) revert InsufficientBond();
        bonds[tester] -= SLASH;
        _push(treasury, SLASH);
        emit Slashed(tester, SLASH, verdictHash);
    }

    // ------------------------------------------------------------------ internals

    function _active(uint256 id) internal view returns (Campaign storage c) {
        c = campaigns[id];
        if (c.status != Status.Active) revert BadCampaign();
    }

    function _scheduleRefund(uint256 id, uint64 at) internal returns (int64 rc, address sched) {
        (bool ok, bytes memory res) = HSS.call(
            abi.encodeWithSignature(
                "scheduleCall(address,uint256,uint256,uint64,bytes)",
                address(this),
                uint256(at),
                REFUND_GAS,
                uint64(0),
                abi.encodeWithSelector(this.refund.selector, id)
            )
        );
        if (!ok) return (int64(-1), address(0));
        (rc, sched) = abi.decode(res, (int64, address));
    }

    function _pull(address from, uint256 amount) internal {
        if (!IERC20(token).transferFrom(from, address(this), amount)) revert TransferFailed();
    }

    function _push(address to, uint256 amount) internal {
        if (!IERC20(token).transfer(to, amount)) revert TransferFailed();
    }
}

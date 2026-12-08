// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {MockUSDC} from "../src/MockUSDC.sol";
import {BoothRegistry} from "../src/BoothRegistry.sol";

contract BoothRegistryTest is Test {
    MockUSDC usdc;
    BoothRegistry registry;
    address vendor = address(0x1234);

    function setUp() public {
        usdc = new MockUSDC();
        registry = new BoothRegistry(address(usdc));
        usdc.mint(vendor, 100 * 10 ** 6);
        vm.prank(vendor);
        usdc.approve(address(registry), type(uint256).max);
    }

    function test_ApplyReviewAndReapplyAfterRejection() public {
        vm.prank(vendor);
        registry.applyForBooth("QmTest1", 10 * 10 ** 6);

        registry.reviewBooth(vendor, BoothRegistry.Status.Rejected);
        assertEq(usdc.balanceOf(vendor), 100 * 10 ** 6);

        vm.prank(vendor);
        registry.applyForBooth("QmTest2", 15 * 10 ** 6);
        assertEq(registry.getBoothAddresses().length, 1);
    }

    function test_RevertReviewToPending() public {
        vm.prank(vendor);
        registry.applyForBooth("QmTest1", 10 * 10 ** 6);
        vm.expectRevert("Invalid target status");
        registry.reviewBooth(vendor, BoothRegistry.Status.Pending);
    }

    function test_CancelApplicationRefundsCollateral() public {
        vm.prank(vendor);
        registry.applyForBooth("QmTest1", 10 * 10 ** 6);
        vm.prank(vendor);
        registry.cancelApplication();
        assertEq(usdc.balanceOf(vendor), 100 * 10 ** 6);
        assertEq(registry.getBoothAddresses().length, 0);
    }

    function test_RevertInsufficientCollateral() public {
        vm.prank(vendor);
        vm.expectRevert("Insufficient collateral stake");
        registry.applyForBooth("QmTest1", 9 * 10 ** 6);
    }

    function test_RevertDuplicatePendingApplication() public {
        vm.prank(vendor);
        registry.applyForBooth("QmTest1", 10 * 10 ** 6);
        vm.prank(vendor);
        vm.expectRevert("Application already exists");
        registry.applyForBooth("QmTest2", 10 * 10 ** 6);
    }

    function test_RevertNonOwnerReview() public {
        vm.prank(vendor);
        registry.applyForBooth("QmTest1", 10 * 10 ** 6);
        vm.prank(vendor);
        vm.expectRevert();
        registry.reviewBooth(vendor, BoothRegistry.Status.Approved);
    }

    function test_RevokeApprovedBooth() public {
        vm.prank(vendor);
        registry.applyForBooth("QmTest1", 10 * 10 ** 6);
        registry.reviewBooth(vendor, BoothRegistry.Status.Approved);

        registry.revokeBooth(vendor);
        assertEq(usdc.balanceOf(vendor), 100 * 10 ** 6);
        (, , BoothRegistry.Status status, ) = registry.booths(vendor);
        assertEq(uint256(status), uint256(BoothRegistry.Status.Rejected));
    }

    function test_ApprovedBoothExitRequiresCooldown() public {
        vm.prank(vendor);
        registry.applyForBooth("QmTest1", 10 * 10 ** 6);
        registry.reviewBooth(vendor, BoothRegistry.Status.Approved);

        vm.prank(vendor);
        vm.expectRevert("Cooldown active");
        registry.cancelApplication();

        vm.prank(vendor);
        registry.requestExit();

        vm.warp(block.timestamp + 1 days);
        vm.prank(vendor);
        registry.cancelApplication();
        assertEq(usdc.balanceOf(vendor), 100 * 10 ** 6);
        assertEq(registry.getBoothAddresses().length, 0);
    }

    function test_AddAndRemoveAdminAndDelegatedReview() public {
        address delegatedAdmin = address(0xBEEF);

        assertTrue(registry.isAdmin(address(this)));
        assertFalse(registry.isAdmin(delegatedAdmin));

        registry.addAdmin(delegatedAdmin);
        assertTrue(registry.isAdmin(delegatedAdmin));
        address[] memory admins = registry.getAdminAddresses();
        assertEq(admins.length, 1);
        assertEq(admins[0], delegatedAdmin);

        vm.prank(vendor);
        registry.applyForBooth("QmDelegated1", 10 * 10 ** 6);

        vm.prank(delegatedAdmin);
        registry.reviewBooth(vendor, BoothRegistry.Status.Approved);
        (, , BoothRegistry.Status approvedStatus, ) = registry.booths(vendor);
        assertEq(uint256(approvedStatus), uint256(BoothRegistry.Status.Approved));

        vm.prank(delegatedAdmin);
        registry.revokeBooth(vendor);
        (, , BoothRegistry.Status revokedStatus, ) = registry.booths(vendor);
        assertEq(uint256(revokedStatus), uint256(BoothRegistry.Status.Rejected));

        registry.removeAdmin(delegatedAdmin);
        assertFalse(registry.isAdmin(delegatedAdmin));
        assertEq(registry.getAdminAddresses().length, 0);

        vm.prank(vendor);
        registry.applyForBooth("QmDelegated2", 10 * 10 ** 6);

        vm.prank(delegatedAdmin);
        vm.expectRevert("Not authorized admin");
        registry.reviewBooth(vendor, BoothRegistry.Status.Approved);
    }

    function test_RevertAdminManagementInvalidInputsAndNonOwner() public {
        address nonOwner = address(0xCAFE);
        address secondAdmin = address(0xD00D);

        vm.prank(nonOwner);
        vm.expectRevert();
        registry.addAdmin(secondAdmin);

        vm.expectRevert("Zero admin address");
        registry.addAdmin(address(0));

        vm.expectRevert("Owner is already admin");
        registry.addAdmin(address(this));

        registry.addAdmin(secondAdmin);

        vm.expectRevert("Already admin");
        registry.addAdmin(secondAdmin);

        vm.prank(nonOwner);
        vm.expectRevert();
        registry.removeAdmin(secondAdmin);

        registry.removeAdmin(secondAdmin);

        vm.expectRevert("Not an admin");
        registry.removeAdmin(secondAdmin);
    }

    function test_RevertRevokeNonApprovedBooth() public {
        vm.expectRevert("Booth not approved");
        registry.revokeBooth(vendor);

        vm.prank(vendor);
        registry.applyForBooth("QmPending", 10 * 10 ** 6);

        vm.expectRevert("Booth not approved");
        registry.revokeBooth(vendor);
    }
}

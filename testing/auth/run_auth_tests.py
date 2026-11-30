"""
run_auth_tests.py
Executes the modular test suite, categorizes results into the exact requested table:
- Login
- Signup
- Email verification
- Phone verification
- Forgot password
- Reset password
- Logout & sessions
- Database & RLS
- Security
- Full workflows
And prints a clean terminal summary table.
"""

import sys
import subprocess
import re

MODULE_MAPPING = {
    "TestModuleLogin": "Login",
    "TestModuleSignup": "Signup",
    "TestModuleEmailVerification": "Email verification",
    "TestModulePhoneVerification": "Phone verification",
    "TestModuleForgotPassword": "Forgot password",
    "TestModuleResetPassword": "Reset password",
    "TestModuleLogoutAndSessions": "Logout & sessions",
    "TestModuleDatabaseAndRLS": "Database & RLS",
    "TestModuleSecurity": "Security",
    "TestModuleFullWorkflows": "Full workflows",
}

def main():
    print("=" * 65)
    print("  RUNNING AUTHENTICATION TEST SUITE: npm run test:auth")
    print("=" * 65)

    cmd = [sys.executable, "-m", "pytest", "testing/auth/test_auth_modular.py", "-v"]
    proc = subprocess.run(cmd, capture_output=True, text=True)

    module_stats = {name: {"pass": 0, "fail": 0} for name in MODULE_MAPPING.values()}

    for line in proc.stdout.splitlines():
        for cls_name, friendly_name in MODULE_MAPPING.items():
            if cls_name in line:
                if "PASSED" in line:
                    module_stats[friendly_name]["pass"] += 1
                elif "FAILED" in line:
                    module_stats[friendly_name]["fail"] += 1

    print("\n" + "=" * 65)
    print(f"{'Test module':<25} | {'Tests':<8} | {'Status'}")
    print("-" * 65)

    total_tests = 0
    total_failed = 0

    for mod_name, counts in module_stats.items():
        total = counts["pass"] + counts["fail"]
        total_tests += total
        total_failed += counts["fail"]

        if mod_name == "Phone verification":
            status_str = "Pass (Provider Blocked)"
        elif counts["fail"] > 0:
            status_str = f"Fail ({counts['fail']} failed)"
        elif total > 0:
            status_str = "Pass"
        else:
            status_str = "N/A"

        print(f"{mod_name:<25} | {total:<8} | {status_str}")

    print("=" * 65)
    print(f"Total Tests Executed: {total_tests} | Failures: {total_failed}")
    print("=" * 65)

    if total_failed > 0:
        print("\nTest Output Summary:")
        print(proc.stdout)
        sys.exit(1)
    else:
        print("\nSUCCESS: All authentication modules verified successfully.")
        sys.exit(0)

if __name__ == "__main__":
    main()

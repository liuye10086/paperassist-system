"""Local-only interactive account administration; no password arguments."""

import argparse
import getpass
import sys
from typing import get_args
from app.auth.accounts import AccountRoleInput
from app.auth.service import bootstrap_admin, create_user, reset_password, set_user_active
from app.core.exceptions import StorageError
from app.auth.passwords import issue_recovery_code


def assist_email_change(email, new_email, operator):
    """The local operator attests identity. Only the recipient can finish the change."""
    import asyncio
    from fastapi import BackgroundTasks
    from app.auth.email_models import AssistedRequest
    from app.auth.email_routes import start_assisted, transaction
    from app.auth.registration import find_account
    from app.auth.service import normalize_email
    if not operator or not operator.strip() or len(operator) > 128 or not operator.isprintable():
        raise ValueError('请使用 --operator 记录核验人。')
    address = normalize_email(email)
    background = BackgroundTasks()
    with transaction() as db:
        row = find_account(db, email=address)
        if not row or row['role'] != 'admin':
            raise StorageError('permission_denied', '该命令仅限管理员账号恢复。', 403)
        try:
            body = AssistedRequest(new_email=new_email, expected_revision=row['admin_revision'],
                                   reason='管理员邮箱不可用，已完成线下身份核验。')
        except ValueError:
            raise StorageError('invalid_request', '请输入有效的新邮箱地址。', 422) from None
        result = start_assisted(db, background, row['id'], body, 'local-cli', operator=operator)
    asyncio.run(background())
    return result['request_id']


def read_password():
    if not sys.stdin.isatty() or not sys.stderr.isatty():
        raise ValueError("密码操作必须在交互式终端执行。")
    first = getpass.getpass("密码: ")
    second = getpass.getpass("再次输入密码: ")
    if first != second:
        raise ValueError("两次输入的密码不一致。")
    return first


def main():
    parser = argparse.ArgumentParser(description="PaperAssist 本机账号管理")
    parser.add_argument(
        "command",
        choices=["bootstrap", "create", "reset-password", "issue-recovery", "assist-email", "disable", "enable"],
    )
    parser.add_argument("--email", required=True)
    parser.add_argument("--role", choices=get_args(AccountRoleInput), default="analyst")
    parser.add_argument("--operator", help="可选本机操作者标识（不代表已认证HTTP身份）")
    args = parser.parse_args()
    try:
        if args.operator is not None and (not 1<=len(args.operator)<=128 or any(ord(c)<32 for c in args.operator)):
            raise ValueError('操作者标识须为1至128个可见字符。')
        if args.command == "bootstrap":
            result = bootstrap_admin(args.email, read_password(),operator=args.operator)
            print(f"管理员已创建；认领 {result['claimed_project_count']} 个历史项目。")
            for project_id in result["claimed_project_ids"]:
                print(project_id)
        elif args.command == "create":
            create_user(args.email, read_password(), args.role,operator=args.operator)
            print("账号已创建。")
        elif args.command == "reset-password":
            reset_password(args.email, read_password(),operator=args.operator)
            print("密码已重置，旧会话已撤销。")
        elif args.command == "assist-email":
            if not all(stream.isatty() for stream in (sys.stdin, sys.stdout, sys.stderr)):
                raise ValueError("换绑必须在交互式终端发起。")
            new_email = input("请输入经核验的新邮箱地址：").strip()
            if input("确认已线下核验管理员身份并发起换绑邮件？输入 YES 继续：").strip() != 'YES':
                raise ValueError("未确认身份核验，未发起换绑。")
            identifier = assist_email_change(args.email, new_email, args.operator)
            print("请由账号本人在登录页填写新邮箱、验证码和申请编号。")
            print(identifier)
        elif args.command == "issue-recovery":
            if not all(stream.isatty() for stream in (sys.stdin, sys.stdout, sys.stderr)):
                raise ValueError("恢复码签发必须在交互式终端执行，不能重定向输出。")
            if input("确认已线下核验该账号持有人身份？输入 YES 继续: ").strip() != "YES":
                raise ValueError("未确认身份核验，未签发恢复码。")
            code = issue_recovery_code(args.email)
            print("恢复码仅显示一次，15分钟内有效；请安全交给已核验的账号持有人。")
            print(code)
        else:
            set_user_active(args.email, args.command == "enable",operator=args.operator)
            print("账号状态已更新，旧会话已撤销。")
    except (ValueError, StorageError) as exc:
        print(str(exc), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

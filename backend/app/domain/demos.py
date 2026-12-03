from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    AgentToken,
    AuditLog,
    ConflictRecord,
    Contract,
    ContractRevision,
    Project,
    ProjectInvitation,
    ProjectMember,
    Task,
    TaskDependency,
    TaskReview,
    TaskSubmission,
    User,
    WebhookSubscription,
)
from app.security import generate_agent_token, generate_invite_code, hash_password


def _utcnow() -> datetime:
    return datetime.now(UTC)


DEMO_TEMPLATES = [
    {
        "id": "bookstore",
        "title": "线上书店 MVP（4人多 Agent 研发协作）",
        "category": "软件研发协作",
        "summary": "内置 4 位角色成员、2 份公共 API/设计契约、3 级父子任务树，可直接体验「并行领地冲突硬拦截」「越界改动 PM 特批豁免」「逐条清单验收」和「父任务自动汇总」。",
        "highlights": [
            "去「任务树」点击《支付回调接口》的「发布」，亲眼触发领地重叠硬拦截",
            "去「验收工作台」体验 PM 特批豁免越界修改，以及逐条勾选验收通过",
            "去「成员与 Agent 接入」查看多角色配置并签发专属 MCP 工牌",
        ],
    },
    {
        "id": "whitepaper",
        "title": "2026 AI 行业年度白皮书（多 Agent 协同撰写）",
        "category": "通用知识/文档协作",
        "summary": "演示非纯代码项目如何用通用章节领地标签（如 doc:chapter-1）隔离分工、共享写作规范契约，并直接用 Markdown 交付成果与验收。",
        "highlights": [
            "通用资源标签 Scope 隔离不同章节，防止多 Agent 写重或风格冲突",
            "在「验收工作台」直接审阅 Markdown 调研正文与验收清单",
            "认领空闲章节任务，体验文档类项目全链路流转",
        ],
    },
]


async def _get_or_create_demo_user(db: AsyncSession, email: str, display_name: str) -> User:
    existing = (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()
    if existing:
        return existing
    user = User(
        email=email,
        display_name=display_name,
        password_hash=hash_password("demo123456"),
    )
    db.add(user)
    await db.flush()
    return user


async def _mint_demo_token(
    db: AsyncSession,
    project_id: str,
    user_id: str,
    name: str,
    agent_type: str,
    permission_overrides: list[str] | None = None,
) -> AgentToken:
    _, prefix, token_hash = generate_agent_token()
    tok = AgentToken(
        project_id=project_id,
        user_id=user_id,
        name=name,
        agent_type=agent_type,
        token_prefix=prefix,
        token_hash=token_hash,
        permission_overrides=permission_overrides,
        last_used_at=_utcnow() - timedelta(minutes=8),
    )
    db.add(tok)
    await db.flush()
    return tok


async def seed_bookstore_demo(db: AsyncSession, owner: User) -> Project:
    now = _utcnow()
    lisi = await _get_or_create_demo_user(db, "lisi.demo@coop.local", "李四（后端）")
    wangwu = await _get_or_create_demo_user(db, "wangwu.demo@coop.local", "王五（前端）")
    zhaoliu = await _get_or_create_demo_user(db, "zhaoliu.demo@coop.local", "赵六（测试验收）")

    project = Project(
        name="线上书店 MVP（Demo 演示项目）",
        description="4 位成员各自携带 Claude Code / Antigravity / Cursor / QA Bot 协同开发的完整示范项目",
        goal="上线支持图书浏览、账号登录、购物车下单和库存扣减的线上书店 MVP，保证前后端按契约并行开发零冲突。",
        success_criteria="核心认证、图书浏览、下单链路全部验收通过，前后端联调无报错，单元测试 100% 通过。",
        constraints=[
            "所有后端 API 必须严格遵守《图书与订单 API 契约》定义的 JSON 字段格式",
            "任何参与方严禁越界修改非本任务领地（exclusive_scopes）内的共享配置或他人代码",
            "所有接口必须附带自动化测试证据后方可提交验收",
        ],
        settings={
            "require_human_task_publish": False,
            "require_human_acceptance": False,
            "lease_timeout_minutes": 120,
            "lease_auto_release": False,
        },
        created_by_id=owner.id,
    )
    db.add(project)
    await db.flush()

    # Members
    db.add_all(
        [
            ProjectMember(project_id=project.id, user_id=owner.id, roles=["owner", "pm", "reviewer"]),
            ProjectMember(project_id=project.id, user_id=lisi.id, roles=["contributor"]),
            ProjectMember(project_id=project.id, user_id=wangwu.id, roles=["contributor"]),
            ProjectMember(project_id=project.id, user_id=zhaoliu.id, roles=["reviewer"]),
        ]
    )

    # Demo Invite Link
    db.add(
        ProjectInvitation(
            project_id=project.id,
            code=generate_invite_code(),
            default_roles=["contributor"],
            max_uses=20,
            expires_at=now + timedelta(days=30),
            created_by_id=owner.id,
        )
    )

    # Demo Agent Tokens
    tok_pm = await _mint_demo_token(db, project.id, owner.id, f"{owner.display_name}-Claude Code", "claude-code")
    tok_be = await _mint_demo_token(db, project.id, lisi.id, "李四-Antigravity 后端助手", "antigravity")
    tok_fe = await _mint_demo_token(db, project.id, wangwu.id, "王五-Cursor 前端助手", "cursor")
    tok_qa = await _mint_demo_token(
        db,
        project.id,
        zhaoliu.id,
        "赵六-QA 预审机器人（只读+评审）",
        "custom",
        permission_overrides=["project:read", "contract:read", "task:read", "task:review", "audit:read"],
    )

    # Contracts (Public read-only blueprints)
    c_api = Contract(
        project_id=project.id,
        title="图书与订单 REST API 契约",
        slug="bookstore-api",
        summary="前后端并行开发必须严格遵守的接口路径与返回结构",
        version=2,
        content=(
            "## 1. 认证接口\n"
            "- `POST /api/auth/login` -> `{ token, user: { id, name } }`\n\n"
            "## 2. 图书接口\n"
            "- `GET /api/books?q=&page=1` -> `{ items: [{ id, title, author, price_cents, stock }], total }`\n"
            "- `GET /api/books/{id}` -> `{ id, title, author, isbn, price_cents, stock, summary }`\n\n"
            "## 3. 订单接口\n"
            "- `POST /api/orders` Body: `{ items: [{ book_id, qty }] }` -> `{ order_id, status, total_cents }`"
        ),
        created_by_id=owner.id,
        updated_by_id=owner.id,
    )
    c_ui = Contract(
        project_id=project.id,
        title="前端页面路由与视觉规范",
        slug="frontend-ui-spec",
        summary="统一色彩、布局断点与路由命名约定",
        version=1,
        content=(
            "- 路由规范：`/login`、`/books`、`/books/[id]`、`/cart`、`/orders`\n"
            "- 金额展示：后端统一传分（`price_cents`），前端统一格式化为 `¥XX.XX`\n"
            "- 空状态与错误提示必须使用统一中文 Toast 组件"
        ),
        created_by_id=owner.id,
        updated_by_id=owner.id,
    )
    db.add_all([c_api, c_ui])
    await db.flush()
    db.add_all(
        [
            ContractRevision(
                contract_id=c_api.id,
                version=1,
                content="初版仅含认证与图书列表接口",
                change_note="初始版本",
                edited_by_user_id=owner.id,
                edited_by_agent_token_id=tok_pm.id,
            ),
            ContractRevision(
                contract_id=c_api.id,
                version=2,
                content=c_api.content,
                change_note="补充下单与库存扣减接口字段",
                edited_by_user_id=owner.id,
                edited_by_agent_token_id=tok_pm.id,
            ),
            ContractRevision(
                contract_id=c_ui.id,
                version=1,
                content=c_ui.content,
                change_note="初始版本",
                edited_by_user_id=owner.id,
            ),
        ]
    )

    # --- Task Tree ---
    # Parent 1: Auth module (DONE - shows automatic bottom-up completion!)
    p_auth = Task(
        project_id=project.id,
        title="阶段一：用户认证模块（已自动汇总完成）",
        description="包含后端认证接口与前端登录页，所有子任务已验收通过，父任务已自动标记完成。",
        goal_alignment="为线上书店提供安全的用户注册登录能力，支撑后续下单归属。",
        status="done",
        priority="high",
        exclusive_scopes=["backend/auth/**", "frontend/auth/**"],
        created_by_user_id=owner.id,
        created_by_agent_token_id=tok_pm.id,
    )
    db.add(p_auth)
    await db.flush()

    t_auth_be = Task(
        project_id=project.id,
        parent_id=p_auth.id,
        title="后端注册与登录 JWT 接口",
        description="实现 /api/auth/login 与密码哈希校验",
        goal_alignment="承接父任务「用户认证模块」",
        status="done",
        priority="high",
        exclusive_scopes=["backend/auth/**"],
        read_scopes=["docs/bookstore-api.md"],
        acceptance_criteria=[
            {"id": "ac_1", "type": "automated_evidence", "description": "登录与鉴权单元测试全部通过", "required": True},
            {"id": "ac_2", "type": "review_checklist", "description": "密码采用 bcrypt 加盐存储", "required": True},
        ],
        claimed_by_user_id=lisi.id,
        claimed_by_agent_token_id=tok_be.id,
        created_by_user_id=owner.id,
        created_by_agent_token_id=tok_pm.id,
    )
    t_auth_fe = Task(
        project_id=project.id,
        parent_id=p_auth.id,
        title="前端登录页与路由守卫",
        description="按 UI 规范实现 /login 页面并对接登录接口",
        goal_alignment="承接父任务「用户认证模块」",
        status="done",
        priority="medium",
        exclusive_scopes=["frontend/auth/**"],
        read_scopes=["docs/bookstore-api.md"],
        acceptance_criteria=[
            {"id": "ac_1", "type": "review_checklist", "description": "未登录访问受保护页自动跳登录", "required": True}
        ],
        claimed_by_user_id=wangwu.id,
        claimed_by_agent_token_id=tok_fe.id,
        created_by_user_id=owner.id,
        created_by_agent_token_id=tok_pm.id,
    )
    db.add_all([t_auth_be, t_auth_fe])
    await db.flush()
    db.add(TaskDependency(project_id=project.id, task_id=t_auth_fe.id, depends_on_task_id=t_auth_be.id))

    # Parent 2: Core Bookstore Flow (IN PROGRESS with integration acceptance criteria)
    p_core = Task(
        project_id=project.id,
        title="阶段二：图书浏览与下单核心链路",
        description="覆盖图书检索、详情展示、购物车与订单库存扣减，全部子任务验收后触发联调集成验收。",
        goal_alignment="直接交付线上书店核心业务闭环，达成项目总目标。",
        status="in_progress",
        priority="urgent",
        exclusive_scopes=["backend/books/**", "backend/orders/**", "frontend/books/**", "frontend/cart/**"],
        acceptance_criteria=[
            {
                "id": "int_1",
                "type": "review_checklist",
                "description": "完整走通「浏览图书 -> 加入购物车 -> 提交订单 -> 库存扣减」联调演示",
                "required": True,
            }
        ],
        created_by_user_id=owner.id,
        created_by_agent_token_id=tok_pm.id,
    )
    db.add(p_core)
    await db.flush()

    # 2.1 IN_REVIEW (ready for the user to try reviewing & approving!)
    t_books_be = Task(
        project_id=project.id,
        parent_id=p_core.id,
        title="后端图书列表与详情 API（👉 可去「验收工作台」亲自验收）",
        description="实现分页检索与图书详情查询，返回格式对齐 bookstore-api v2 契约。",
        goal_alignment="承接父任务「图书浏览与订单核心链路」",
        status="in_review",
        priority="high",
        exclusive_scopes=["backend/books/**"],
        read_scopes=["contracts/bookstore-api"],
        acceptance_criteria=[
            {"id": "ac_1", "type": "automated_evidence", "description": "图书检索与分页单元测试 100% 通过", "required": True},
            {"id": "ac_2", "type": "review_checklist", "description": "返回字段与 bookstore-api v2 契约完全一致", "required": True},
        ],
        claimed_by_user_id=lisi.id,
        claimed_by_agent_token_id=tok_be.id,
        created_by_user_id=owner.id,
        created_by_agent_token_id=tok_pm.id,
    )

    # 2.2 IN_PROGRESS with an OUT-OF-BOUNDS submission blocked (ready for PM waiver demo!)
    t_orders_be = Task(
        project_id=project.id,
        parent_id=p_core.id,
        title="后端下单与库存扣减接口（⚠️ 含越界修改拦截，可体验 PM 特批豁免）",
        description="实现 POST /api/orders，支持事务内扣减图书库存并生成订单记录。",
        goal_alignment="承接父任务「图书浏览与订单核心链路」",
        status="in_progress",
        priority="urgent",
        exclusive_scopes=["backend/orders/**"],
        read_scopes=["contracts/bookstore-api"],
        acceptance_criteria=[
            {"id": "ac_1", "type": "automated_evidence", "description": "并发下单防超卖测试通过", "required": True},
            {"id": "ac_2", "type": "review_checklist", "description": "库存不足时返回明确中文错误码", "required": True},
        ],
        claimed_by_user_id=lisi.id,
        claimed_by_agent_token_id=tok_be.id,
        lease_expires_at=now + timedelta(minutes=95),
        created_by_user_id=owner.id,
        created_by_agent_token_id=tok_pm.id,
    )

    # 2.3 READY (user can claim it directly!)
    t_books_fe = Task(
        project_id=project.id,
        parent_id=p_core.id,
        title="前端图书列表与详情页（👉 可点「认领上锁」亲自体验执行与交作业）",
        description="实现 /books 搜索筛选列表和 /books/[id] 详情展示，金额格式化为 ¥XX.XX。",
        goal_alignment="承接父任务「图书浏览与订单核心链路」",
        status="ready",
        priority="medium",
        exclusive_scopes=["frontend/books/**"],
        read_scopes=["contracts/bookstore-api", "contracts/frontend-ui-spec"],
        acceptance_criteria=[
            {"id": "ac_1", "type": "review_checklist", "description": "支持关键词搜索与库存状态展示", "required": True},
            {"id": "ac_2", "type": "review_checklist", "description": "移动端与桌面端布局自适应", "required": True},
        ],
        created_by_user_id=owner.id,
        created_by_agent_token_id=tok_pm.id,
    )

    # 2.4 BLOCKED (depends on 2.2 and 2.3)
    t_cart_fe = Task(
        project_id=project.id,
        parent_id=p_core.id,
        title="前端购物车与下单结算页（等待前置依赖自动解锁）",
        description="等后端下单接口和前端图书页验收通过后，本任务将自动从「等待前置」解锁为「可认领」。",
        goal_alignment="承接父任务「图书浏览与订单核心链路」",
        status="blocked",
        priority="medium",
        exclusive_scopes=["frontend/cart/**"],
        read_scopes=["contracts/bookstore-api"],
        acceptance_criteria=[
            {"id": "ac_1", "type": "review_checklist", "description": "支持增减数量并展示总价", "required": True}
        ],
        created_by_user_id=owner.id,
        created_by_agent_token_id=tok_pm.id,
    )
    db.add_all([t_books_be, t_orders_be, t_books_fe, t_cart_fe])
    await db.flush()
    db.add_all(
        [
            TaskDependency(project_id=project.id, task_id=t_cart_fe.id, depends_on_task_id=t_orders_be.id),
            TaskDependency(project_id=project.id, task_id=t_cart_fe.id, depends_on_task_id=t_books_fe.id),
        ]
    )

    # Draft task intentionally overlapping t_orders_be (`backend/orders/**`) to demonstrate HARD BLOCK on publish!
    t_conflict_demo = Task(
        project_id=project.id,
        title="【冲突演示草稿】支付回调处理（👉 点「发布」体验领地冲突硬拦截！）",
        description="本草稿故意声明了与《后端下单与库存扣减接口》重叠的领地 backend/orders/payment.py 且未加先后依赖。直接点「发布」会触发防冲突硬拦截；点「排依赖」勾上《后端下单与库存扣减接口》后再点「发布」即可放行！",
        goal_alignment="完善订单支付回调状态更新，服务线上书店完整交易闭环。",
        status="draft",
        priority="high",
        exclusive_scopes=["backend/orders/payment.py"],
        acceptance_criteria=[
            {"id": "ac_1", "type": "automated_evidence", "description": "回调验签与幂等性测试通过", "required": True}
        ],
        created_by_user_id=owner.id,
        created_by_agent_token_id=tok_pm.id,
    )
    db.add(t_conflict_demo)
    await db.flush()

    # Submissions & Reviews
    sub_auth_be = TaskSubmission(
        project_id=project.id,
        task_id=t_auth_be.id,
        submitted_by_user_id=lisi.id,
        submitted_by_agent_token_id=tok_be.id,
        summary="已完成注册登录 API 及 JWT 签发，pytest 14/14 通过",
        git_branch="feat/auth-backend",
        git_commit_sha="a81c4f92d01",
        pr_url="https://github.com/demo/bookstore/pull/1",
        changed_scopes=["backend/auth/router.py", "backend/auth/security.py", "backend/auth/test_auth.py"],
        out_of_bounds_scopes=[],
        evidence_items=[{"criteria_id": "ac_1", "note": "pytest tests/test_auth.py -> 14 passed in 0.42s"}],
        status="approved",
    )
    sub_books_be = TaskSubmission(
        project_id=project.id,
        task_id=t_books_be.id,
        submitted_by_user_id=lisi.id,
        submitted_by_agent_token_id=tok_be.id,
        summary="已完成图书分页检索与详情接口，完全对齐 bookstore-api v2 契约",
        deliverable_markdown=(
            "### 交付自检报告\n"
            "- 实现 `GET /api/books`（支持关键词 `q` 与分页）与 `GET /api/books/{id}`\n"
            "- 新增 11 个单元测试，覆盖空结果、越界页码与库存字段校验\n"
            "- 运行结果：`11 passed in 0.35s`"
        ),
        git_branch="feat/books-api",
        git_commit_sha="c93e7b1102a",
        pr_url="https://github.com/demo/bookstore/pull/3",
        changed_scopes=["backend/books/router.py", "backend/books/service.py", "backend/books/test_books.py"],
        out_of_bounds_scopes=[],
        evidence_items=[{"criteria_id": "ac_1", "note": "pytest backend/books -> 11 passed"}],
        status="pending_review",
    )
    sub_orders_oob = TaskSubmission(
        project_id=project.id,
        task_id=t_orders_be.id,
        submitted_by_user_id=lisi.id,
        submitted_by_agent_token_id=tok_be.id,
        summary="完成订单创建与乐观锁防超卖，并顺手在全局配置文件新增了订单超时参数",
        deliverable_markdown="已在 `backend/orders/service.py` 实现数据库行级锁防超卖；为配置订单超时时长，修改了 `backend/shared/config.py`。",
        git_branch="feat/orders-api",
        git_commit_sha="f40d21e889b",
        pr_url="https://github.com/demo/bookstore/pull/4",
        changed_scopes=["backend/orders/router.py", "backend/orders/service.py", "backend/shared/config.py"],
        out_of_bounds_scopes=["backend/shared/config.py"],
        evidence_items=[{"criteria_id": "ac_1", "note": "并发 50 线程抢购测试零超卖"}],
        status="scope_blocked",
    )
    db.add_all([sub_auth_be, sub_books_be, sub_orders_oob])
    await db.flush()

    db.add(
        TaskReview(
            project_id=project.id,
            task_id=t_auth_be.id,
            submission_id=sub_auth_be.id,
            reviewer_user_id=zhaoliu.id,
            reviewer_agent_token_id=tok_qa.id,
            decision="approve",
            comment="鉴权逻辑严谨、测试证据充分，验收通过。",
            checklist_results=[
                {"criteria_id": "ac_1", "passed": True, "note": "14 passed"},
                {"criteria_id": "ac_2", "passed": True, "note": "已复核 bcrypt"},
            ],
        )
    )

    # Conflict Record for the OOB submission
    db.add(
        ConflictRecord(
            project_id=project.id,
            conflict_type="out_of_bounds_change",
            task_id=t_orders_be.id,
            overlapping_scopes=["backend/shared/config.py"],
            message="任务「后端下单与库存扣减接口」提交的改动包含越界路径：backend/shared/config.py（允许领地：['backend/orders/**']）",
            resolution_status="open",
        )
    )

    # Sample Webhook
    db.add(
        WebhookSubscription(
            project_id=project.id,
            name="团队消息通知示例（可删除或替换为真实地址）",
            target_url="https://example.com/hooks/agent-coop-demo",
            events=["task.ready", "conflict.detected", "submission.created"],
            is_active=False,
            created_by_id=owner.id,
        )
    )

    # Rich Audit Logs showing Human vs Agent attribution
    db.add_all(
        [
            AuditLog(
                project_id=project.id,
                actor_user_id=owner.id,
                action="project.created",
                resource_type="project",
                resource_id=project.id,
                details={"name": project.name},
                created_at=now - timedelta(hours=3),
            ),
            AuditLog(
                project_id=project.id,
                actor_user_id=owner.id,
                actor_agent_token_id=tok_pm.id,
                actor_agent_name=tok_pm.name,
                action="task.published",
                resource_type="task",
                resource_id=p_core.id,
                details={"title": "阶段二：图书浏览与下单核心链路"},
                created_at=now - timedelta(hours=2),
            ),
            AuditLog(
                project_id=project.id,
                actor_user_id=lisi.id,
                actor_agent_token_id=tok_be.id,
                actor_agent_name=tok_be.name,
                action="submission.created",
                resource_type="submission",
                resource_id=sub_books_be.id,
                details={"title": "后端图书列表与详情 API 已提交验收"},
                created_at=now - timedelta(minutes=35),
            ),
            AuditLog(
                project_id=project.id,
                actor_user_id=lisi.id,
                actor_agent_token_id=tok_be.id,
                actor_agent_name=tok_be.name,
                action="submission.scope_blocked",
                resource_type="submission",
                resource_id=sub_orders_oob.id,
                details={"reason": "改动越界：backend/shared/config.py"},
                created_at=now - timedelta(minutes=12),
            ),
        ]
    )

    await db.commit()
    await db.refresh(project)
    return project


async def seed_whitepaper_demo(db: AsyncSession, owner: User) -> Project:
    now = _utcnow()
    researcher = await _get_or_create_demo_user(db, "chen.demo@coop.local", "陈研（行业研究员）")
    editor = await _get_or_create_demo_user(db, "lin.demo@coop.local", "林编（主编验收）")

    project = Project(
        name="2026 AI 行业年度白皮书（通用文档协作 Demo）",
        description="演示非代码团队如何利用章节领地标签（doc:chapter-*）让多个人的 AI 写作助手互不干扰地协同成书",
        goal="完成一份 3 万字、数据口径统一、结构严谨的《2026 多智能体协作趋势白皮书》并交付排版。",
        success_criteria="全部 3 大核心章节与终稿统稿均通过主编验收清单，引用数据均标注一手出处。",
        constraints=[
            "全文统一使用中文，专业缩写首次出现须附英文全称（如 Model Context Protocol, MCP）",
            "禁止引用 2024 年之前的过时市场规模数据，每个结论必须给出公开来源",
            "各章节作者只能编辑本章节领地标签，不得改写总大纲契约",
        ],
        settings={
            "require_human_task_publish": False,
            "require_human_acceptance": True,
            "lease_timeout_minutes": 180,
            "lease_auto_release": False,
        },
        created_by_id=owner.id,
    )
    db.add(project)
    await db.flush()

    db.add_all(
        [
            ProjectMember(project_id=project.id, user_id=owner.id, roles=["owner", "pm", "reviewer"]),
            ProjectMember(project_id=project.id, user_id=researcher.id, roles=["contributor"]),
            ProjectMember(project_id=project.id, user_id=editor.id, roles=["reviewer"]),
        ]
    )

    tok_res = await _mint_demo_token(db, project.id, researcher.id, "陈研-深度调研 Agent", "custom")

    c_style = Contract(
        project_id=project.id,
        title="白皮书统一样式与术语口径规范",
        slug="whitepaper-style-guide",
        summary="确保不同 Agent 写出的章节文风一致、数据口径统一",
        version=1,
        content=(
            "1. **结构规范**：每章包含「核心洞察（3条）」「趋势分析」「典型案例」「量化数据表」四部分。\n"
            "2. **术语统一**：统一称作「多智能体协作网关」，不混用「代理路由器」。\n"
            "3. **字数控制**：单章 6,000 ~ 8,000 字，段落简洁有力。"
        ),
        created_by_id=owner.id,
        updated_by_id=owner.id,
    )
    db.add(c_style)
    await db.flush()

    t_outline = Task(
        project_id=project.id,
        title="全书总大纲与数据口径定稿",
        goal_alignment="统一全书逻辑主线，防止各章节内容重复或互相矛盾。",
        status="done",
        priority="high",
        exclusive_scopes=["doc:outline"],
        created_by_user_id=owner.id,
    )
    t_ch1 = Task(
        project_id=project.id,
        title="第一章：全球与国内 Agent 协作市场格局（👉 可在「验收工作台」审阅正文）",
        description="调研 2025-2026 企业级 AI Agent 采用率与协作痛点。",
        goal_alignment="奠定白皮书市场背景与需求合理性。",
        status="in_review",
        priority="high",
        exclusive_scopes=["doc:chapter-1-market"],
        read_scopes=["doc:outline"],
        acceptance_criteria=[
            {"id": "ac_1", "type": "automated_evidence", "description": "所有市场数据均标注统计年份与来源机构", "required": True},
            {"id": "ac_2", "type": "review_checklist", "description": "文风符合《白皮书统一样式规范》", "required": True},
        ],
        claimed_by_user_id=researcher.id,
        claimed_by_agent_token_id=tok_res.id,
        created_by_user_id=owner.id,
    )
    t_ch2 = Task(
        project_id=project.id,
        title="第二章：开放协议演进（MCP / A2A 与 BYOA 架构）",
        description="剖析为什么企业正在从封闭单框架转向开放协议网关。",
        goal_alignment="阐明白皮书核心技术趋势判断。",
        status="ready",
        priority="medium",
        exclusive_scopes=["doc:chapter-2-tech"],
        read_scopes=["doc:outline"],
        acceptance_criteria=[
            {"id": "ac_1", "type": "review_checklist", "description": "清晰对比集中式框架与开放网关的优劣", "required": True}
        ],
        created_by_user_id=owner.id,
    )
    t_final = Task(
        project_id=project.id,
        title="全书统稿、交叉核对与最终发布（等待各章验收后解锁）",
        goal_alignment="汇总所有验收章节，产出最终可发布白皮书。",
        status="blocked",
        priority="high",
        exclusive_scopes=["doc:final-release"],
        read_scopes=["doc:chapter-1-market", "doc:chapter-2-tech"],
        created_by_user_id=owner.id,
    )
    db.add_all([t_outline, t_ch1, t_ch2, t_final])
    await db.flush()
    db.add_all(
        [
            TaskDependency(project_id=project.id, task_id=t_ch1.id, depends_on_task_id=t_outline.id),
            TaskDependency(project_id=project.id, task_id=t_ch2.id, depends_on_task_id=t_outline.id),
            TaskDependency(project_id=project.id, task_id=t_final.id, depends_on_task_id=t_ch1.id),
            TaskDependency(project_id=project.id, task_id=t_final.id, depends_on_task_id=t_ch2.id),
        ]
    )

    db.add(
        TaskSubmission(
            project_id=project.id,
            task_id=t_ch1.id,
            submitted_by_user_id=researcher.id,
            submitted_by_agent_token_id=tok_res.id,
            summary="第一章初稿完成（约 6,500 字），含 3 条核心洞察与数据来源核对表",
            deliverable_markdown=(
                "## 第一章：Agent 协作市场格局（节选）\n\n"
                "### 核心洞察\n"
                "1. **工具碎片化成为新常态**：研发与业务团队成员普遍同时使用 2~4 款不同厂商的 AI Agent。\n"
                "2. **跨人跨 Agent 冲突高发**：缺乏统一领地隔离和验收标准导致返工率上升。\n"
                "3. **协议网关兴起**：以 MCP (Model Context Protocol) 为底座的 BYOA 协作网关成为团队首选。"
            ),
            changed_scopes=["doc:chapter-1-market"],
            out_of_bounds_scopes=[],
            evidence_items=[{"criteria_id": "ac_1", "note": "附 2025-2026 公开行业报告引用 8 处"}],
            status="pending_review",
        )
    )

    db.add(
        AuditLog(
            project_id=project.id,
            actor_user_id=researcher.id,
            actor_agent_token_id=tok_res.id,
            actor_agent_name=tok_res.name,
            action="submission.created",
            resource_type="submission",
            resource_id=t_ch1.id,
            details={"title": "第一章初稿提交等待主编终审"},
            created_at=now - timedelta(minutes=20),
        )
    )

    await db.commit()
    await db.refresh(project)
    return project

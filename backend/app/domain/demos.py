from datetime import UTC, datetime, timedelta
from functools import partial
from typing import Literal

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


_ENGLISH_DEMO_TEMPLATES = [
    {
        "id": "bookstore",
        "title": "Online Bookstore MVP (Four-Person Agent Collaboration)",
        "category": "Software Development",
        "summary": (
            "Explore a sample project with four teammates, two shared contracts, and a nested task tree. "
            "Try publishing a conflicting task, waiving an out-of-scope change, "
            "and approving work against a checklist."
        ),
        "highlights": [
            "Publish the payment callback draft in the task tree to see the gateway block overlapping scopes.",
            "Open the review workbench to try a PM scope waiver and approve a submission item by item.",
            "Open Members & Agent Access to see team roles and issue an MCP token.",
        ],
    },
    {
        "id": "whitepaper",
        "title": "2026 AI Industry Annual Whitepaper (Collaborative Writing)",
        "category": "Research & Documentation",
        "summary": (
            "Use chapter scopes such as doc:chapter-1 to divide up a writing project. "
            "Work from a shared style guide and submit and review drafts in Markdown."
        ),
        "highlights": [
            "Give each author a chapter scope so agents can work in parallel without duplicating work.",
            "Review the Markdown draft and acceptance checklist in the review workbench.",
            "Claim a chapter to try the full documentation workflow.",
        ],
    },
]


def get_demo_templates(lang: Literal["zh", "en"] = "zh") -> list[dict]:
    return _ENGLISH_DEMO_TEMPLATES if lang == "en" else DEMO_TEMPLATES


def _localized_text(lang: Literal["zh", "en"], zh: str, en: str) -> str:
    return en if lang == "en" else zh


async def _get_or_create_demo_user(
    db: AsyncSession, username: str, display_name: str, lang: Literal["zh", "en"]
) -> User:
    # Fixture users have global display names. Separate them by locale so seeding one
    # language cannot give a later demo in the other language the wrong display names.
    email = f"{username}.en.demo@coop.local" if lang == "en" else f"{username}.demo@coop.local"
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


async def seed_bookstore_demo(db: AsyncSession, owner: User, lang: Literal["zh", "en"] = "zh") -> Project:
    text = partial(_localized_text, lang)
    now = _utcnow()
    lisi = await _get_or_create_demo_user(db, "lisi", text("李四（后端）", "Li Si (Backend)"), lang)
    wangwu = await _get_or_create_demo_user(db, "wangwu", text("王五（前端）", "Wang Wu (Frontend)"), lang)
    zhaoliu = await _get_or_create_demo_user(db, "zhaoliu", text("赵六（测试验收）", "Zhao Liu (QA Reviewer)"), lang)

    project = Project(
        name=text("线上书店 MVP（Demo 演示项目）", "Online Bookstore MVP (Demo)"),
        description=text(
            "4 位成员各自携带 Claude Code / Antigravity / Cursor / QA Bot 协同开发的完整示范项目",
            "Four teammates build a bookstore together with Claude Code, Antigravity, Cursor, and a QA bot.",
        ),
        goal=text(
            "上线支持图书浏览、账号登录、购物车下单和库存扣减的线上书店 MVP，保证前后端按契约并行开发零冲突。",
            "Launch a bookstore MVP with browsing, sign-in, checkout, and stock updates. Use shared contracts so "
            "frontend and backend work can proceed in parallel without scope conflicts.",
        ),
        success_criteria=text(
            "核心认证、图书浏览、下单链路全部验收通过，前后端联调无报错，单元测试 100% 通过。",
            "Authentication, browsing, and checkout pass review. Frontend and backend integration runs without "
            "errors, and all unit tests pass.",
        ),
        constraints=[
            text(
                "所有后端 API 必须严格遵守《图书与订单 API 契约》定义的 JSON 字段格式",
                "All backend APIs must use the JSON fields defined in the Books and Orders REST API Contract.",
            ),
            text(
                "任何参与方严禁越界修改非本任务领地（exclusive_scopes）内的共享配置或他人代码",
                "Keep changes within the task's exclusive_scopes. Shared configuration and work owned by other tasks "
                "require separate authorization.",
            ),
            text(
                "所有接口必须附带自动化测试证据后方可提交验收",
                "Include automated test evidence with every API submission.",
            ),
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
    tok_be = await _mint_demo_token(
        db,
        project.id,
        lisi.id,
        text("李四-Antigravity 后端助手", "Li Si - Antigravity Backend Assistant"),
        "antigravity",
    )
    tok_fe = await _mint_demo_token(
        db, project.id, wangwu.id, text("王五-Cursor 前端助手", "Wang Wu - Cursor Frontend Assistant"), "cursor"
    )
    tok_qa = await _mint_demo_token(
        db,
        project.id,
        zhaoliu.id,
        text("赵六-QA 预审机器人（只读+评审）", "Zhao Liu - QA Review Bot (Read and Review)"),
        "custom",
        permission_overrides=["project:read", "contract:read", "task:read", "task:review", "audit:read"],
    )

    # Contracts (Public read-only blueprints)
    c_api = Contract(
        project_id=project.id,
        title=text("图书与订单 REST API 契约", "Books and Orders REST API Contract"),
        slug="bookstore-api",
        summary=text(
            "前后端并行开发必须严格遵守的接口路径与返回结构",
            "Shared routes and response formats for frontend and backend development.",
        ),
        version=2,
        content=text(
            "## 1. 认证接口\n"
            "- `POST /api/auth/login` -> `{ token, user: { id, name } }`\n\n"
            "## 2. 图书接口\n"
            "- `GET /api/books?q=&page=1` -> `{ items: [{ id, title, author, price_cents, stock }], total }`\n"
            "- `GET /api/books/{id}` -> `{ id, title, author, isbn, price_cents, stock, summary }`\n\n"
            "## 3. 订单接口\n"
            "- `POST /api/orders` Body: `{ items: [{ book_id, qty }] }` -> `{ order_id, status, total_cents }`",
            "## 1. Authentication\n"
            "- `POST /api/auth/login` -> `{ token, user: { id, name } }`\n"
            "\n"
            "## 2. Books\n"
            "- `GET /api/books?q=&page=1` -> `{ items: [{ id, title, author, price_cents, stock }], total }`\n"
            "- `GET /api/books/{id}` -> `{ id, title, author, isbn, price_cents, stock, summary }`\n"
            "\n"
            "## 3. Orders\n"
            "- `POST /api/orders` body: `{ items: [{ book_id, qty }] }` -> `{ order_id, status, total_cents }`",
        ),
        created_by_id=owner.id,
        updated_by_id=owner.id,
    )
    c_ui = Contract(
        project_id=project.id,
        title=text("前端页面路由与视觉规范", "Frontend Routes and UI Guidelines"),
        slug="frontend-ui-spec",
        summary=text(
            "统一色彩、布局断点与路由命名约定",
            "Shared conventions for colors, responsive breakpoints, and route names.",
        ),
        version=1,
        content=text(
            "- 路由规范：`/login`、`/books`、`/books/[id]`、`/cart`、`/orders`\n"
            "- 金额展示：后端统一传分（`price_cents`），前端统一格式化为 `¥XX.XX`\n"
            "- 空状态与错误提示必须使用统一中文 Toast 组件",
            "- Routes: `/login`, `/books`, `/books/[id]`, `/cart`, and `/orders`.\n"
            "- Prices: the API returns `price_cents`. Format amounts as `¥XX.XX` in the UI.\n"
            "- Use the shared English toast component for empty states and errors.",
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
                content=text(
                    "初版仅含认证与图书列表接口",
                    "The first version covers authentication and the book listing endpoint.",
                ),
                change_note=text("初始版本", "Initial version"),
                edited_by_user_id=owner.id,
                edited_by_agent_token_id=tok_pm.id,
            ),
            ContractRevision(
                contract_id=c_api.id,
                version=2,
                content=c_api.content,
                change_note=text("补充下单与库存扣减接口字段", "Added fields for order placement and stock updates."),
                edited_by_user_id=owner.id,
                edited_by_agent_token_id=tok_pm.id,
            ),
            ContractRevision(
                contract_id=c_ui.id,
                version=1,
                content=c_ui.content,
                change_note=text("初始版本", "Initial version"),
                edited_by_user_id=owner.id,
            ),
        ]
    )

    # --- Task Tree ---
    # Parent 1: Auth module (DONE - shows automatic bottom-up completion!)
    p_auth = Task(
        project_id=project.id,
        title=text("阶段一：用户认证模块（已自动汇总完成）", "Phase 1: User Authentication (Completed Automatically)"),
        description=text(
            "包含后端认证接口与前端登录页，所有子任务已验收通过，父任务已自动标记完成。",
            "Covers the authentication API and login page. All child tasks passed review, so the parent task closed "
            "automatically.",
        ),
        goal_alignment=text(
            "为线上书店提供安全的用户注册登录能力，支撑后续下单归属。",
            "Give bookstore customers a secure way to register and sign in so orders can be associated with their "
            "accounts.",
        ),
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
        title=text("后端注册与登录 JWT 接口", "Backend Registration and JWT Login"),
        description=text(
            "实现 /api/auth/login 与密码哈希校验", "Implement /api/auth/login and verify hashed passwords."
        ),
        goal_alignment=text("承接父任务「用户认证模块」", "Supports the User Authentication milestone."),
        status="done",
        priority="high",
        exclusive_scopes=["backend/auth/**"],
        read_scopes=["docs/bookstore-api.md"],
        acceptance_criteria=[
            {
                "id": "ac_1",
                "type": "automated_evidence",
                "description": text("登录与鉴权单元测试全部通过", "All login and authentication unit tests pass."),
                "required": True,
            },
            {
                "id": "ac_2",
                "type": "review_checklist",
                "description": text("密码采用 bcrypt 加盐存储", "Passwords are salted and hashed with bcrypt."),
                "required": True,
            },
        ],
        claimed_by_user_id=lisi.id,
        claimed_by_agent_token_id=tok_be.id,
        created_by_user_id=owner.id,
        created_by_agent_token_id=tok_pm.id,
    )
    t_auth_fe = Task(
        project_id=project.id,
        parent_id=p_auth.id,
        title=text("前端登录页与路由守卫", "Frontend Login and Route Guards"),
        description=text(
            "按 UI 规范实现 /login 页面并对接登录接口",
            "Build the /login page to the UI spec and connect it to the login API.",
        ),
        goal_alignment=text("承接父任务「用户认证模块」", "Supports the User Authentication milestone."),
        status="done",
        priority="medium",
        exclusive_scopes=["frontend/auth/**"],
        read_scopes=["docs/bookstore-api.md"],
        acceptance_criteria=[
            {
                "id": "ac_1",
                "type": "review_checklist",
                "description": text(
                    "未登录访问受保护页自动跳登录",
                    "Redirect signed-out visitors to the login page when they open a protected route.",
                ),
                "required": True,
            }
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
        title=text("阶段二：图书浏览与下单核心链路", "Phase 2: Book Browsing and Checkout"),
        description=text(
            "覆盖图书检索、详情展示、购物车与订单库存扣减，全部子任务验收后触发联调集成验收。",
            "Covers search, book details, cart, and stock updates. Integration review starts once all child tasks "
            "pass review.",
        ),
        goal_alignment=text(
            "直接交付线上书店核心业务闭环，达成项目总目标。",
            "Deliver the core bookstore shopping flow from browsing through checkout.",
        ),
        status="in_progress",
        priority="urgent",
        exclusive_scopes=["backend/books/**", "backend/orders/**", "frontend/books/**", "frontend/cart/**"],
        acceptance_criteria=[
            {
                "id": "int_1",
                "type": "review_checklist",
                "description": text(
                    "完整走通「浏览图书 -> 加入购物车 -> 提交订单 -> 库存扣减」联调演示",
                    "Demonstrate the full flow from browsing and adding a book to the cart through checkout and "
                    "stock deduction.",
                ),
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
        title=text(
            "后端图书列表与详情 API（👉 可去「验收工作台」亲自验收）", "Book Listing and Details API (Ready for Review)"
        ),
        description=text(
            "实现分页检索与图书详情查询，返回格式对齐 bookstore-api v2 契约。",
            "Implement paginated book search and a book details endpoint using the bookstore-api v2 response format.",
        ),
        goal_alignment=text(
            "承接父任务「图书浏览与订单核心链路」", "Supports the Book Browsing and Checkout milestone."
        ),
        status="in_review",
        priority="high",
        exclusive_scopes=["backend/books/**"],
        read_scopes=["contracts/bookstore-api"],
        acceptance_criteria=[
            {
                "id": "ac_1",
                "type": "automated_evidence",
                "description": text(
                    "图书检索与分页单元测试 100% 通过", "All book search and pagination unit tests pass."
                ),
                "required": True,
            },
            {
                "id": "ac_2",
                "type": "review_checklist",
                "description": text(
                    "返回字段与 bookstore-api v2 契约完全一致", "Response fields match the bookstore-api v2 contract."
                ),
                "required": True,
            },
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
        title=text(
            "后端下单与库存扣减接口（⚠️ 含越界修改拦截，可体验 PM 特批豁免）",
            "Order API and Stock Updates (Try a PM Scope Waiver)",
        ),
        description=text(
            "实现 POST /api/orders，支持事务内扣减图书库存并生成订单记录。",
            "Implement POST /api/orders to deduct stock and create the order in one transaction.",
        ),
        goal_alignment=text(
            "承接父任务「图书浏览与订单核心链路」", "Supports the Book Browsing and Checkout milestone."
        ),
        status="in_progress",
        priority="urgent",
        exclusive_scopes=["backend/orders/**"],
        read_scopes=["contracts/bookstore-api"],
        acceptance_criteria=[
            {
                "id": "ac_1",
                "type": "automated_evidence",
                "description": text(
                    "并发下单防超卖测试通过", "Concurrent checkout tests confirm that the API never oversells."
                ),
                "required": True,
            },
            {
                "id": "ac_2",
                "type": "review_checklist",
                "description": text(
                    "库存不足时返回明确中文错误码", "Return a clear error code when stock is insufficient."
                ),
                "required": True,
            },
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
        title=text(
            "前端图书列表与详情页（👉 可点「认领上锁」亲自体验执行与交作业）",
            "Frontend Book Listing and Details (Available to Claim)",
        ),
        description=text(
            "实现 /books 搜索筛选列表和 /books/[id] 详情展示，金额格式化为 ¥XX.XX。",
            "Build search and filters on /books and a details view on /books/[id]. Format prices as ¥XX.XX.",
        ),
        goal_alignment=text(
            "承接父任务「图书浏览与订单核心链路」", "Supports the Book Browsing and Checkout milestone."
        ),
        status="ready",
        priority="medium",
        exclusive_scopes=["frontend/books/**"],
        read_scopes=["contracts/bookstore-api", "contracts/frontend-ui-spec"],
        acceptance_criteria=[
            {
                "id": "ac_1",
                "type": "review_checklist",
                "description": text(
                    "支持关键词搜索与库存状态展示", "Support keyword search and display stock availability."
                ),
                "required": True,
            },
            {
                "id": "ac_2",
                "type": "review_checklist",
                "description": text("移动端与桌面端布局自适应", "The layout works on mobile and desktop."),
                "required": True,
            },
        ],
        created_by_user_id=owner.id,
        created_by_agent_token_id=tok_pm.id,
    )

    # 2.4 BLOCKED (depends on 2.2 and 2.3)
    t_cart_fe = Task(
        project_id=project.id,
        parent_id=p_core.id,
        title=text("前端购物车与下单结算页（等待前置依赖自动解锁）", "Cart and Checkout UI (Waiting on Dependencies)"),
        description=text(
            "等后端下单接口和前端图书页验收通过后，本任务将自动从「等待前置」解锁为「可认领」。",
            "This task becomes available to claim after the order API and the book pages pass review.",
        ),
        goal_alignment=text(
            "承接父任务「图书浏览与订单核心链路」", "Supports the Book Browsing and Checkout milestone."
        ),
        status="blocked",
        priority="medium",
        exclusive_scopes=["frontend/cart/**"],
        read_scopes=["contracts/bookstore-api"],
        acceptance_criteria=[
            {
                "id": "ac_1",
                "type": "review_checklist",
                "description": text(
                    "支持增减数量并展示总价", "Allow customers to update quantities and show the total price."
                ),
                "required": True,
            }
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
        title=text(
            "【冲突演示草稿】支付回调处理（👉 点「发布」体验领地冲突硬拦截！）",
            "Payment Callback Handler (Conflict Demo Draft)",
        ),
        description=text(
            "本草稿故意声明了与《后端下单与库存扣减接口》重叠的领地 backend/orders/payment.py 且未加先后依赖。直接点「发布」会触发防冲突硬拦截；点「排依赖」勾上《后端下单与库存扣减接口》后再点「发布」即可放行！",
            "This draft claims backend/orders/payment.py, which overlaps with Order API and Stock Updates. Try "
            "publishing it to see the gateway block the overlap. Add the order API task as a dependency and publish "
            "again to resolve the conflict.",
        ),
        goal_alignment=text(
            "完善订单支付回调状态更新，服务线上书店完整交易闭环。",
            "Update order payment status when a callback arrives to complete the bookstore checkout flow.",
        ),
        status="draft",
        priority="high",
        exclusive_scopes=["backend/orders/payment.py"],
        acceptance_criteria=[
            {
                "id": "ac_1",
                "type": "automated_evidence",
                "description": text(
                    "回调验签与幂等性测试通过", "Callback signature verification and idempotency tests pass."
                ),
                "required": True,
            }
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
        summary=text(
            "已完成注册登录 API 及 JWT 签发，pytest 14/14 通过",
            "Implemented registration, login, and JWT issuance. All 14 pytest tests pass.",
        ),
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
        summary=text(
            "已完成图书分页检索与详情接口，完全对齐 bookstore-api v2 契约",
            "Implemented paginated book search and book details to the bookstore-api v2 contract.",
        ),
        deliverable_markdown=text(
            "### 交付自检报告\n"
            "- 实现 `GET /api/books`（支持关键词 `q` 与分页）与 `GET /api/books/{id}`\n"
            "- 新增 11 个单元测试，覆盖空结果、越界页码与库存字段校验\n"
            "- 运行结果：`11 passed in 0.35s`",
            "### Delivery checks\n"
            "- Implemented `GET /api/books` with keyword search (`q`) and pagination, plus `GET /api/books/{id}`.\n"
            "- Added 11 tests covering empty results, out-of-range pages, and stock fields.\n"
            "- Test results: `11 passed in 0.35s`.",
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
        summary=text(
            "完成订单创建与乐观锁防超卖，并顺手在全局配置文件新增了订单超时参数",
            "Implemented order creation with optimistic locking to prevent overselling and added an order timeout to "
            "shared configuration.",
        ),
        deliverable_markdown=text(
            "已在 `backend/orders/service.py` 实现数据库行级锁防超卖；为配置订单超时时长，修改了 `backend/shared/config.py`。",
            "Added row-level locking in `backend/orders/service.py` to prevent overselling and updated "
            "`backend/shared/config.py` to configure the order timeout.",
        ),
        git_branch="feat/orders-api",
        git_commit_sha="f40d21e889b",
        pr_url="https://github.com/demo/bookstore/pull/4",
        changed_scopes=["backend/orders/router.py", "backend/orders/service.py", "backend/shared/config.py"],
        out_of_bounds_scopes=["backend/shared/config.py"],
        evidence_items=[
            {
                "criteria_id": "ac_1",
                "note": text(
                    "并发 50 线程抢购测试零超卖",
                    "A stress test with 50 concurrent buyers confirmed there was no overselling.",
                ),
            }
        ],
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
            comment=text(
                "鉴权逻辑严谨、测试证据充分，验收通过。", "Authentication checks and test evidence look good. Approved."
            ),
            checklist_results=[
                {"criteria_id": "ac_1", "passed": True, "note": "14 passed"},
                {
                    "criteria_id": "ac_2",
                    "passed": True,
                    "note": text("已复核 bcrypt", "Verified bcrypt password hashing."),
                },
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
            message=text(
                "任务「后端下单与库存扣减接口」提交的改动包含越界路径：backend/shared/config.py（允许领地：['backend/orders/**']）",
                "Order API and Stock Updates changed backend/shared/config.py, which is outside its allowed scope, "
                "backend/orders/**.",
            ),
            resolution_status="open",
        )
    )

    # Sample Webhook
    db.add(
        WebhookSubscription(
            project_id=project.id,
            name=text(
                "团队消息通知示例（可删除或替换为真实地址）",
                "Team Notification Example (Replace with your own webhook URL or delete)",
            ),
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
                details={"title": p_core.title},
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
                details={
                    "title": text(
                        "后端图书列表与详情 API 已提交验收", "Book Listing and Details API submitted for review"
                    )
                },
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
                details={
                    "reason": text(
                        "改动越界：backend/shared/config.py", "Out-of-scope change: backend/shared/config.py"
                    )
                },
                created_at=now - timedelta(minutes=12),
            ),
        ]
    )

    await db.commit()
    await db.refresh(project)
    return project


async def seed_whitepaper_demo(db: AsyncSession, owner: User, lang: Literal["zh", "en"] = "zh") -> Project:
    text = partial(_localized_text, lang)
    now = _utcnow()
    researcher = await _get_or_create_demo_user(
        db, "chen", text("陈研（行业研究员）", "Chen Yan (Industry Researcher)"), lang
    )
    editor = await _get_or_create_demo_user(db, "lin", text("林编（主编验收）", "Lin Bian (Editor-in-Chief)"), lang)

    project = Project(
        name=text("2026 AI 行业年度白皮书（通用文档协作 Demo）", "2026 AI Industry Annual Whitepaper (Doc Demo)"),
        description=text(
            "演示非代码团队如何利用章节领地标签（doc:chapter-*）让多个人的 AI 写作助手互不干扰地协同成书",
            "See how a writing team uses chapter scopes (doc:chapter-*) to let contributors and their AI assistants "
            "work in parallel.",
        ),
        goal=text(
            "完成一份 3 万字、数据口径统一、结构严谨的《2026 多智能体协作趋势白皮书》并交付排版。",
            "Produce a structured, 30,000-word whitepaper on 2026 multi-agent collaboration trends. Use consistent "
            "data definitions and deliver a manuscript ready for layout.",
        ),
        success_criteria=text(
            "全部 3 大核心章节与终稿统稿均通过主编验收清单，引用数据均标注一手出处。",
            "The editor approves all three core chapters and the final manuscript. Every statistic cites a primary "
            "source.",
        ),
        constraints=[
            text(
                "全文统一使用中文，专业缩写首次出现须附英文全称（如 Model Context Protocol, MCP）",
                "Write in English and spell out technical abbreviations on first use, such as Model Context Protocol "
                "(MCP).",
            ),
            text(
                "禁止引用 2024 年之前的过时市场规模数据，每个结论必须给出公开来源",
                "Use market-size data from 2024 onward and cite a public source for every finding.",
            ),
            text(
                "各章节作者只能编辑本章节领地标签，不得改写总大纲契约",
                "Authors may edit only the chapters in their task scopes. The master outline is a shared contract.",
            ),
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

    tok_res = await _mint_demo_token(
        db, project.id, researcher.id, text("陈研-深度调研 Agent", "Chen Yan - Research Agent"), "custom"
    )

    c_style = Contract(
        project_id=project.id,
        title=text("白皮书统一样式与术语口径规范", "Whitepaper Style and Terminology Guide"),
        slug="whitepaper-style-guide",
        summary=text(
            "确保不同 Agent 写出的章节文风一致、数据口径统一",
            "Keep the writing style and data definitions consistent across chapters written by different agents.",
        ),
        version=1,
        content=text(
            "1. **结构规范**：每章包含「核心洞察（3条）」「趋势分析」「典型案例」「量化数据表」四部分。\n"
            "2. **术语统一**：统一称作「多智能体协作网关」，不混用「代理路由器」。\n"
            "3. **字数控制**：单章 6,000 ~ 8,000 字，段落简洁有力。",
            "1. **Structure:** Each chapter includes three key findings, a trend analysis, case studies, and a data table.\n"
            "2. **Terminology:** Use “multi-agent collaboration gateway” consistently.\n"
            "3. **Length:** Aim for 6,000 to 8,000 words per chapter and keep paragraphs concise.",
        ),
        created_by_id=owner.id,
        updated_by_id=owner.id,
    )
    db.add(c_style)
    await db.flush()

    t_outline = Task(
        project_id=project.id,
        title=text("全书总大纲与数据口径定稿", "Finalize the Outline and Data Standards"),
        goal_alignment=text(
            "统一全书逻辑主线，防止各章节内容重复或互相矛盾。",
            "Give the whitepaper a shared structure and prevent chapters from repeating or contradicting one another.",
        ),
        status="done",
        priority="high",
        exclusive_scopes=["doc:outline"],
        created_by_user_id=owner.id,
    )
    t_ch1 = Task(
        project_id=project.id,
        title=text(
            "第一章：全球与国内 Agent 协作市场格局（👉 可在「验收工作台」审阅正文）",
            "Chapter 1: Global and Chinese Markets for Agent Collaboration (Ready for Review)",
        ),
        description=text(
            "调研 2025-2026 企业级 AI Agent 采用率与协作痛点。",
            "Research enterprise adoption of AI agents and the barriers to collaboration in 2025 and 2026.",
        ),
        goal_alignment=text(
            "奠定白皮书市场背景与需求合理性。",
            "Establish the market context and explain why teams need better collaboration tools.",
        ),
        status="in_review",
        priority="high",
        exclusive_scopes=["doc:chapter-1-market"],
        read_scopes=["doc:outline"],
        acceptance_criteria=[
            {
                "id": "ac_1",
                "type": "automated_evidence",
                "description": text(
                    "所有市场数据均标注统计年份与来源机构",
                    "Every market figure includes the year and the organization that published it.",
                ),
                "required": True,
            },
            {
                "id": "ac_2",
                "type": "review_checklist",
                "description": text(
                    "文风符合《白皮书统一样式规范》", "The chapter follows the Whitepaper Style and Terminology Guide."
                ),
                "required": True,
            },
        ],
        claimed_by_user_id=researcher.id,
        claimed_by_agent_token_id=tok_res.id,
        created_by_user_id=owner.id,
    )
    t_ch2 = Task(
        project_id=project.id,
        title=text(
            "第二章：开放协议演进（MCP / A2A 与 BYOA 架构）",
            "Chapter 2: Open Protocols (MCP, A2A, and BYOA Architecture)",
        ),
        description=text(
            "剖析为什么企业正在从封闭单框架转向开放协议网关。",
            "Explain why enterprises are moving from single-framework environments to gateways that use open "
            "protocols.",
        ),
        goal_alignment=text(
            "阐明白皮书核心技术趋势判断。", "Explain the technical trends behind the whitepaper's conclusions."
        ),
        status="ready",
        priority="medium",
        exclusive_scopes=["doc:chapter-2-tech"],
        read_scopes=["doc:outline"],
        acceptance_criteria=[
            {
                "id": "ac_1",
                "type": "review_checklist",
                "description": text(
                    "清晰对比集中式框架与开放网关的优劣",
                    "Compare the trade-offs of centralized frameworks and open gateways.",
                ),
                "required": True,
            }
        ],
        created_by_user_id=owner.id,
    )
    t_final = Task(
        project_id=project.id,
        title=text(
            "全书统稿、交叉核对与最终发布（等待各章验收后解锁）",
            "Compile, Fact-Check, and Publish the Whitepaper (Waiting on Chapter Reviews)",
        ),
        goal_alignment=text(
            "汇总所有验收章节，产出最终可发布白皮书。",
            "Combine the approved chapters into a manuscript ready for publication.",
        ),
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
            summary=text(
                "第一章初稿完成（约 6,500 字），含 3 条核心洞察与数据来源核对表",
                "Completed the first draft of Chapter 1 (about 6,500 words), with three key findings and a source "
                "verification table.",
            ),
            deliverable_markdown=(
                text(
                    "## 第一章：Agent 协作市场格局（节选）\n\n"
                    "### 核心洞察\n"
                    "1. **工具碎片化成为新常态**：研发与业务团队成员普遍同时使用 2~4 款不同厂商的 AI Agent。\n"
                    "2. **跨人跨 Agent 冲突高发**：缺乏统一领地隔离和验收标准导致返工率上升。\n"
                    "3. **协议网关兴起**：以 MCP (Model Context Protocol) 为底座的 BYOA 协作网关成为团队首选。",
                    "## Chapter 1: The Market for Agent Collaboration (Excerpt)\n"
                    "\n"
                    "### Key Findings\n"
                    "1. **Teams work across tools:** Engineering and business teams often use two to four AI agents from different vendors.\n"
                    "2. **Overlapping work leads to rework:** Without clear boundaries and shared acceptance criteria, people and agents are more likely to duplicate or undo each other's work.\n"
                    "3. **Open gateways are gaining traction:** Teams are turning to gateways built on Model Context Protocol (MCP) so members can collaborate with the agents they already use.",
                )
            ),
            changed_scopes=["doc:chapter-1-market"],
            out_of_bounds_scopes=[],
            evidence_items=[
                {
                    "criteria_id": "ac_1",
                    "note": text(
                        "附 2025-2026 公开行业报告引用 8 处",
                        "Includes eight citations to public industry reports from 2025 and 2026.",
                    ),
                }
            ],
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
            details={
                "title": text("第一章初稿提交等待主编终审", "Chapter 1 draft submitted for final editorial review")
            },
            created_at=now - timedelta(minutes=20),
        )
    )

    await db.commit()
    await db.refresh(project)
    return project

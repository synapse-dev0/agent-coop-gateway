from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.config import settings
from app.database import get_db
from app.domain.demos import get_demo_templates, seed_bookstore_demo, seed_whitepaper_demo
from app.models import ProjectMember, User
from app.rbac import compute_member_permissions
from app.schemas import AuthResponse, ProjectOut, UserOut
from app.security import create_access_token, hash_password

router = APIRouter(prefix="/api/v1/demos", tags=["demos"])


class DemoSeedRequest(BaseModel):
    template: Literal["bookstore", "whitepaper"] = "bookstore"
    lang: Literal["zh", "en"] = "zh"


@router.get("/status")
async def get_demo_status() -> dict[str, bool]:
    return {"enabled": settings.enable_demo}


@router.get("/templates")
async def list_demo_templates(lang: Literal["zh", "en"] = Query(default="zh")) -> list[dict]:
    return get_demo_templates(lang)


@router.post("/quick-login", response_model=AuthResponse)
async def demo_quick_login(
    db: AsyncSession = Depends(get_db),
    lang: Literal["zh", "en"] = Query(default="zh"),
) -> AuthResponse:
    """One-click demo account login; automatically seeds the Bookstore Demo on first visit."""
    if not settings.enable_demo:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="当前环境已关闭演示模式（COOP_ENABLE_DEMO=false）",
        )
    demo_email = "demo@coop.local"
    user = (await db.execute(select(User).where(User.email == demo_email))).scalar_one_or_none()
    if not user:
        user = User(
            email=demo_email,
            display_name="Zhang San (Demo Host)" if lang == "en" else "张三（演示体验官）",
            password_hash=hash_password("demo123456"),
        )
        db.add(user)
        await db.commit()
        await db.refresh(user)

    existing_membership = (
        await db.execute(select(ProjectMember).where(ProjectMember.user_id == user.id).limit(1))
    ).scalar_one_or_none()
    if not existing_membership:
        await seed_bookstore_demo(db, user, lang=lang)

    token = create_access_token(user.id, user.email)
    return AuthResponse(access_token=token, user=UserOut.model_validate(user))


@router.post("/seed", response_model=ProjectOut, status_code=status.HTTP_201_CREATED)
async def create_demo_project(
    payload: DemoSeedRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> ProjectOut:
    if not settings.enable_demo:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="当前环境已关闭演示模式（COOP_ENABLE_DEMO=false）",
        )
    if payload.template == "bookstore":
        project = await seed_bookstore_demo(db, current_user, lang=payload.lang)
    elif payload.template == "whitepaper":
        project = await seed_whitepaper_demo(db, current_user, lang=payload.lang)
    else:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="未知的 Demo 模板")

    roles = ["owner", "pm", "reviewer"]
    perms = compute_member_permissions(roles)
    return ProjectOut(
        id=project.id,
        name=project.name,
        description=project.description,
        goal=project.goal,
        success_criteria=project.success_criteria,
        constraints=list(project.constraints or []),
        settings=dict(project.settings or {}),
        created_by_id=project.created_by_id,
        created_at=project.created_at,
        updated_at=project.updated_at,
        my_roles=roles,
        my_permissions=sorted(perms),
    )

from django.urls import path, include
from rest_framework.routers import DefaultRouter
from rest_framework_simplejwt.views import TokenRefreshView
from .views import (
    InspectionViewSet, ai_analyze_image, ai_analyze_delta, ai_analyze_exit_photo,
    CustomTokenObtainPairView, ai_jobs_status, photo_upload_intent
)

router = DefaultRouter()
router.register(r'inspections', InspectionViewSet)

urlpatterns = [
    # Auth
    path('auth/login/', CustomTokenObtainPairView.as_view(), name='token_obtain_pair'),
    path('auth/refresh/', TokenRefreshView.as_view(), name='token_refresh'),
    
    path('', include(router.urls)),
    path('photos/upload-intent/', photo_upload_intent, name='photo-upload-intent'),
    path('ai/analyze-image/', ai_analyze_image, name='ai-analyze-image'),
    path('ai/analyze-delta/', ai_analyze_delta, name='ai-analyze-delta'),
    path('ai/analyze-exit-photo/', ai_analyze_exit_photo, name='ai-analyze-exit-photo'),
    path('ai/jobs/<uuid:job_id>/', ai_jobs_status, name='ai-jobs-status'),
]

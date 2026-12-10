from rest_framework.throttling import UserRateThrottle
from rest_framework.views import exception_handler
from rest_framework.exceptions import Throttled
from rest_framework.response import Response

class BurstRateThrottle(UserRateThrottle):
    scope = 'burst'
    
class SustainedRateThrottle(UserRateThrottle):
    scope = 'sustained'
    
def custom_exception_handler(exc, context):
    response = exception_handler(exc, context)
    if isinstance(exc, Throttled):
        custom_response_data = {
            'error': 'Limite de requisições excedido.'
        }
        response.data = custom_response_data
    return response

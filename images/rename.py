import os
import re

# ================= 配置区域 =================

# 1. 你的文件名列表（已去除.png后缀，防止双重后缀）
names_data = """
电磁学上练习一-第3题
电磁学上练习二-第1题
电磁学上练习二-第3题
电磁学上练习三-第1题
电磁学上练习三-第3题
电磁学上练习三-第4题
电磁学上练习四-第1题
电磁学上练习四-第2题
电磁学上练习五-第1题
电磁学上练习五-第5题
电磁学下练习一-第1题
电磁学下练习一-第2题
电磁学下练习二-第1题
电磁学下练习二-第3题
电磁学下练习四-第1题
电磁学下练习四-第3题
电磁学下练习五-第2题
电磁学下练习六-第2题
电磁学下练习七-第3题
热学练习二-第2题
热学练习二-第4题
热学练习三-第4题
热学练习四-第3题
热学练习四-第4题
电磁学上综合测试-第4题
电磁学上综合测试-第7题
电磁学上综合测试-第8题
电磁学上综合测试-第9题
电磁学上综合测试-第10题
电磁学上综合测试-第12题
电磁学上综合测试-第13题
电磁学上综合测试-第14题
电磁学上综合测试-第18题
电磁学上综合测试-第19题
电磁学上综合测试-第20题
电磁学上综合测试-第21题
电磁学下综合测试-第1题
电磁学下综合测试-第2题
电磁学下综合测试-第3题
电磁学下综合测试-第4题
电磁学下综合测试-第5题
电磁学下综合测试-第6题
电磁学下综合测试-第7题
电磁学下综合测试-第9题
电磁学下综合测试-第10题
热学综合测试-第7题
热学综合测试-第8题
热学综合测试-第9题
热学综合测试-第10题
热学综合测试-第13题
"""

# 2. 图片文件的后缀名
extension = ".png"

# ===========================================

def sanitize_filename(name):
    """清理文件名中不合法的字符"""
    name = name.strip()
    return re.sub(r'[<>:"/\\|?*]', '_', name)

def batch_rename():
    # 强制获取脚本所在的目录，解决 "未找到" 问题
    current_folder = os.path.dirname(os.path.abspath(__file__))
    
    # 分割列表并去掉空行
    name_list = [line for line in names_data.split('\n') if line.strip()]
    
    print(f"工作目录: {current_folder}")
    print(f"列表里共有 {len(name_list)} 个新名字，准备开始...\n")

    for index, new_name_raw in enumerate(name_list):
        count = index + 1  # 对应 1.png, 2.png ...
        
        # 构造原始文件名 (例如 1.png)
        old_filename = f"{count}{extension}"
        
        # 构造新文件名
        clean_name = sanitize_filename(new_name_raw)
        new_filename = f"{clean_name}{extension}"
        
        # 完整路径
        old_path = os.path.join(current_folder, old_filename)
        new_path = os.path.join(current_folder, new_filename)

        # 检查原文件是否存在
        if os.path.exists(old_path):
            try:
                # 避免重复重命名
                if os.path.exists(new_path):
                    print(f"[跳过] 目标已存在: {new_filename}")
                else:
                    os.rename(old_path, new_path)
                    print(f"[成功] {old_filename} -> {new_filename}")
            except Exception as e:
                print(f"[错误] {e}")
        else:
            # 如果列表有50个名字，但文件夹里只有49张图，这里会提示
            print(f"[未找到] 缺文件: {old_filename} (本该改成: {clean_name})")

    input("\n所有操作完成！按回车键退出...")

if __name__ == "__main__":
    batch_rename()